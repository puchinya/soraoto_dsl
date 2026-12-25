// Words under the notes (spec §39.8).
import type * as A from "./ast.ts";
import type { NoteItem } from "./events.ts";
import { EventId } from "./ids.ts";
import type { Words } from "./names.ts";
import type { Lyric } from "./song.ts";
import { type Context, describe, fail, reference, type Scope } from "./values.ts";

interface Unit { kind: "unit" | "hold" | "skip"; surface: string; reading: string; at: A.Span; wordAfter: boolean; phraseStart: boolean; phraseEnd: boolean }
interface Read { units: Unit[]; language?: string; voice?: A.Atom; prefix: boolean; /** The next unit begins a phrase. */ phrase: boolean }

const SMALL = new Set("ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ"), KANA = /[\p{sc=Hiragana}\p{sc=Katakana}ー]/u, KANJI = /\p{sc=Han}/u, SIGN = /[\p{P}\p{S}]/u;

/** Letters of one word, cut into what one note sings. `{` and `}` are doubled when they are letters. */
function cut(word: string, bad: () => never): { surface: string; reading: string }[] {
  const out: { surface: string; reading: string; kind: "kana" | "kanji" | "other" | "sign" | "read" }[] = [];
  const chars = [...word];
  for (let i = 0; i < chars.length; i++) {
    let c = chars[i];
    if ((c === "{" || c === "}") && chars[i + 1] === c) i++;
    else if (c === "}") return bad();
    else if (c === "{") {
      let reading = "";
      for (i++; ; i++) {
        c = chars[i];
        if (c === undefined) return bad();
        if ((c === "{" || c === "}") && chars[i + 1] === c) { reading += c; i++; } else if (c === "}") break; else if (c === "{") return bad(); else reading += c;
      }
      let surface = "", last = out.at(-1);
      // The reading belongs to all the kanji before it, or to the last unit.
      if (last?.kind === "kanji") while (last?.kind === "kanji") { surface = last.surface + surface; out.pop(); last = out.at(-1); } else if (last && last.kind !== "read") { surface = last.surface; out.pop(); }
      if (!reading) return bad();
      out.push({ surface, reading, kind: "read" });
      continue;
    }
    const last = out.at(-1), kind = KANA.test(c) ? "kana" : KANJI.test(c) ? "kanji" : SIGN.test(c) ? "sign" : "other";
    if (last && (kind === "sign" || SMALL.has(c) || (kind === "other" && last.kind === "other"))) { if (last.kind !== "read") last.reading += c; last.surface += c; } else if (last?.kind === "sign") { last.surface += c; last.reading += c; last.kind = kind; } else out.push({ surface: c, reading: c, kind });
  }
  return out.map(({ surface, reading }) => ({ surface, reading }));
}

function read(lyrics: A.Lyrics, scope: Scope, context: Context, out: Read = { units: [], prefix: false, phrase: true }): Read {
  for (const item of lyrics.items) {
    if (item.kind === "bad") continue;
    if (item.kind === "ref") {
      const v = reference(item, scope, context);
      if (v.t !== "content" || v.v.sort !== "lyrics") return fail(scope, item, "type", `$${item.name} is ${describe(v)}, not lyrics`);
      read(v.v.node as A.Lyrics, v.v.scope, context, out);
      continue;
    }
    if (item.kind === "setting") {
      const { name, value } = item;
      if (name.text === "language") out.language = value.kind === "string" ? language(value.value, scope, value) : fail(scope, value, "type", 'language needs a text like "ja-JP"');
      else if (name.text === "voice") out.voice = value.kind === "path" ? value : fail(scope, value, "type", "voice needs the name of a voice");
      else if (name.text === "alignment") out.prefix = value.kind === "path" && ["exact", "prefix"].includes(value.text) ? value.text === "prefix" : fail(scope, value, "type", "alignment is exact or prefix");
      else if (name.text === "phoneme_alphabet") return fail(scope, item, "unsupported", "This version has no phonemes yet");
      else return fail(scope, name, "unknown", `lyrics have language, voice, alignment and phoneme_alphabet, not ${name.text}`);
      continue;
    }
    const { units } = out, say = (message: string) => fail(scope, item, "lyrics", message);
    for (const word of item.value.normalize("NFC").split(/[ \t\n\r\f\v]+/).filter(Boolean)) for (const piece of word.split(/([/|_])/).filter(Boolean)) {
      const last = units.at(-1);
      if (piece === "/") {
        if (!last) return say("/ stands between two words");
        if (last.wordAfter) return say("/ cannot follow another /");
        last.wordAfter = true;
      } else if (piece === "|") { if (last) last.phraseEnd = true; out.phrase = true; } else if (piece === "_") {
        if (!last || last.kind === "skip") return say("_ goes on with the word before it, and there is none");
        units.push({ kind: "hold", surface: "", reading: "", at: item, wordAfter: false, phraseStart: false, phraseEnd: false });
      } else if (piece === ".") units.push({ kind: "skip", surface: "", reading: "", at: item, wordAfter: false, phraseStart: false, phraseEnd: false });
      else for (const u of cut(piece, () => say("{ and } stand around a reading, like 今日{きょう}. Write {{ or }} for the letter"))) {
        units.push({ kind: "unit", ...u, at: item, wordAfter: false, phraseStart: out.phrase, phraseEnd: false });
        out.phrase = false;
      }
    }
  }
  return out;
}

/** `ja-jp` becomes `ja-JP`. */
export function language(tag: string, scope: Scope, at: A.Span): string {
  try { return Intl.getCanonicalLocales(tag)[0]; } catch { return fail(scope, at, "type", `${tag} is not a language like "ja-JP"`); }
}

/** Puts a verse under the notes of one voice. Gives the words by note, and changes nothing. */
export function align(words: Words, scope: Scope, notes: NoteItem[], voices: string[], fallback: string, context: Context): Map<NoteItem, Lyric> {
  const { units, language = fallback, voice, prefix } = read(words.lyrics, scope, context), named = voices.filter(Boolean);
  if (!voice && voices.length > 1) return fail(scope, words.target, "arguments", `Write voice: with one of ${named.join(", ")}`);
  if (voice && !voices.includes(voice.text)) return fail(scope, voice, "unknown", `There is no voice ${voice.text}`);
  const slots = new Map<string, NoteItem[]>();
  for (const n of [...notes].sort((a, b) => a.at.compare(b.at))) {
    if (n.pitch === undefined || (voice && n.voice !== voice.text)) continue;
    const key = `${n.chord} ${n.at}`, slot = slots.get(key);
    if (slot) slot.push(n); else slots.set(key, [n]);
  }
  const rows = [...slots.values()], result = new Map<NoteItem, Lyric>();
  if (units.length > rows.length || (units.length < rows.length && !prefix)) return fail(scope, units[rows.length]?.at ?? words.lyrics, "lyrics", `${words.target.text} has ${rows.length} notes for ${units.length} parts of the words${units.length < rows.length ? ". Use _ to hold, . to skip, or alignment: prefix" : ""}`);
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.kind !== "unit") continue;
    let count = 1;
    while (units[i + count]?.kind === "hold") count++;
    const held = units.slice(i, i + count), unit = EventId.lyric(rows[i][0].id, words.verse ?? 1);
    for (let index = 0; index < count; index++) for (const n of rows[i + index]) result.set(n, {
      unit, surface: u.surface, reading: u.reading, language, wordAfter: held.some((h) => h.wordAfter), phraseStart: u.phraseStart, phraseEnd: held.some((h) => h.phraseEnd), index, count,
    });
  }
  return result;
}
