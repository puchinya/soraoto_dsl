// Places audio files in the parts of a section and changes how they play (spec §41, §64).
import type * as A from "../../../engine/compiler/ast.ts";
import { inTurn } from "./check.ts";
import { putIn } from "./settings.ts";
import { clipText, setClip, writeOut } from "./structure.ts";
import { type Change, append, insert, refuse, replace, strike, textOf } from "./text.ts";
import { type Part, type Song, partIn, sectionOf, walk, writtenPart } from "./tree.ts";

/** Where a clip is: the section, the track and its number in the part. */
export interface Place { section: string; track: string; bars: number }
const blocksIn = (p: A.Pattern) => p.items.filter((i): i is Extract<A.Common, { kind: "audio" }> => i.kind === "audio");
export const clipsIn = (part: Part | undefined): A.Clip[] => (part?.value.kind === "pattern" ? blocksIn(part.value).flatMap((b) => b.items.filter((c) => c.kind === "clip")) : []);
/** A part without anything that a sound would play. */
export const onlyAudio = (p: A.Pattern) => p.items.length > 0 && p.items.every((i) => i.kind === "audio");

/** Puts a file at `1.1`. Notes that the track has there stay, also those that come with another section. */
export function addAudio(source: string, file: Song, { section, track, bars }: Place, at: string, path: string): Change[] {
  const line = `${at} ${JSON.stringify(path)}`, put = (s: string, f: Song): Change[] => {
    const sec = sectionOf(f, section), own = partIn(sec, track);
    if (!own) return append(s, sec, `${track} {\n  audio {\n    ${line}\n  }\n}`);
    if (own.value.kind !== "pattern") return refuse("copied");
    const block = blocksIn(own.value)[0];
    return block ? append(s, block, line) : append(s, own.value, `audio {\n  ${line}\n}`);
  };
  const own = partIn(sectionOf(file, section), track), from = writtenPart(file, section, track);
  if (!from || from.part === own) return put(source, file);
  // A part that only changes bars of another one would no longer do so.
  const whole = (s: string, f: Song) => (!own && onlyAudio(from.pattern) ? setClip(s, f, section, track, clipText(s, f, from.section.name.text, from.part.name.text)!) : writeOut(s, f, { section, track, bars }));
  return inTurn(source, [whole, put]);
}
/** Takes a clip out, and what has nothing else in it. */
export function removeAudio(source: string, file: Song, section: string, track: string, clip: A.Clip): Change[] {
  const part = partIn(sectionOf(file, section), track), block = part?.value.kind === "pattern" ? blocksIn(part.value).find((b) => b.items.includes(clip)) : undefined;
  if (!block) return refuse("gone");
  return strike(source, block.items.length > 1 ? clip : (part!.value as A.Pattern).items.length > 1 ? block : part!);
}
export const moveAudio = (clip: A.Clip, at: string): Change[] => (/^\d+\.\d+(?:[+-].+)?$/.test(at) ? replace(clip.at, at) : refuse("word", at));

/** Blocks inside a clip, and what each of them cannot be without. */
const NEEDS: Record<string, string> = { fade_in: "duration", fade_out: "duration", loop: "repeat" };
const find = (s: A.Settings | undefined, name: string) => s?.items.find((i): i is A.Setting => i.kind === "setting" && i.name.text === name);
/** The value of `gain`, or of `fade_in.duration`. */
export function valueIn(clip: A.Clip, path: string): A.Span | undefined {
  const [word, key] = path.split("."), v = find(clip.settings, word)?.value;
  return key ? (v?.kind === "settings" ? find(v, key)?.value : undefined) : v;
}
export function setAudio(source: string, clip: A.Clip, path: string, text: string | null): Change[] {
  const [word, key] = path.split("."), { settings } = clip, found = find(settings, word), block = key && found?.value.kind === "settings" ? found.value : undefined;
  if (key && block && (text !== null || (key !== NEEDS[word] && block.items.length > 1))) return putIn(source, block, key, text);
  if (text === null) return key && block && key !== NEEDS[word] && !find(block, key) ? [] : settings ? putIn(source, settings, word, null, clip) : [];
  const said = key ? `${word} { ${key}: ${text} }` : `${word}: ${text}`;
  if (!settings) return insert(clip.to, ` { ${said} }`);
  if (!key) return putIn(source, settings, word, text);
  const last = settings.items.at(-1);
  return last ? insert(last.to, `  ${said}`) : replace(settings, `{ ${said} }`);
}
/** Seconds of the file that a clip uses, or null when its times are not plain ones. */
export function usedOf(source: string, clip: A.Clip, whole: number): number | null {
  const timeOf = (path: string, usual: number) => { const v = valueIn(clip, path), m = v && /^([\d.]+)(ms|s)$/.exec(textOf(source, v)); return !v ? usual : m ? Number(m[1]) / (m[2] === "ms" ? 1000 : 1) : NaN; };
  const seconds = timeOf("source_end", whole) - timeOf("source_start", 0);
  return seconds > 0 ? seconds : null;
}
/** The tempo of a file of which `seconds` are `beats` quarter notes, as it is written. */
export const tempoFrom = (beats: number, seconds: number) => String(+((beats * 60) / seconds).toFixed(3));
/** Every place of a song that plays a file. */
export function usesOf(file: Song, path: string): A.Clip[] {
  const out: A.Clip[] = [];
  walk(file.items, (n) => { const c = n as unknown as A.Clip; if (c.kind === "clip" && c.file.value.normalize("NFC") === path) out.push(c); });
  return out;
}
/** Writes bars beside the audio of a part that has only that. `body` is a clip of silence. */
export function addNotes(source: string, file: Song, section: string, track: string, body: string): Change[] {
  const from = writtenPart(file, section, track) ?? refuse("gone"), text = clipText(source, file, from.section.name.text, from.part.name.text)!;
  return setClip(source, file, section, track, `${body.replace(/\s*\}$/, "")}\n  ${text.slice(text.indexOf("{") + 1, text.lastIndexOf("}")).trim()}\n}`);
}
