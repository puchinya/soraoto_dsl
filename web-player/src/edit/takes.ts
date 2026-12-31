// Edits the takes of a part and what is heard of them (spec §64.10).
import type * as A from "../../../engine/compiler/ast.ts";
import { partsOf } from "../../../engine/compiler/plan.ts";
import { type Ratio, ZERO } from "../../../engine/compiler/ratio.ts";
import type { Clip, Comp, Song } from "../../../engine/compiler/song.ts";
import { beatAfter, beatsOf, secondsAt } from "../core/timing.ts";
import { type Where, blocksIn, clipsIn, heardAt, moveAudio, own, partAt, setAudio } from "./audio.ts";
import { type Piece, type Placed, type Setting, clipText, cut, fine, lasts, timeText } from "./clips.ts";
import { inTurn } from "./check.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { type Change, append, insert, refuse, replace, strike, textOf } from "./text.ts";
import type { Part, Song as Source } from "./tree.ts";

/** From where on a take is heard. `take` is null for silence. */
export interface Row { at: Ratio; take: string | null }
export const takesIn = (part: Part | undefined) => (part?.value.kind === "pattern" ? part.value.items.find((i): i is A.Takes => i.kind === "takes") : undefined);
/** The takes that a section plays, also those of another section. */
export const takesOf = (file: Source, place: Where) => takesIn(heardAt(file, place));
export const takeIn = (all: A.Takes, name: string) => all.items.find((i): i is A.Take => i.kind === "take" && i.name.text === name) ?? refuse("gone", name);
export const listOf = (all: A.Takes) => all.items.filter((i) => i.kind === "take");
export const clipsOfTake = (take: A.Take) => take.items.filter((c) => c.kind === "clip");
const compIn = (all: A.Takes) => all.items.find((i) => i.kind === "comp"), crossIn = (all: A.Takes) => all.items.find((i) => i.kind === "crossfade");
export const crossText = (source: string, all: A.Takes) => { const c = crossIn(all); return c ? textOf(source, c.value) : ""; };

/** Lines with the same take are one, and there is always one. */
export const tidy = (rows: readonly Row[]): Row[] => { const out = rows.filter((r, i) => !i || r.take !== rows[i - 1].take); return out.length ? out : [{ at: ZERO, take: null }]; };
/** Hears a take between two places. What comes after goes on as it was. */
export function assign(rows: readonly Row[], take: string | null, from: Ratio, to: Ratio | null): Row[] {
  const before = rows.filter((r) => r.at.compare(from) < 0), after = to ? rows.filter((r) => r.at.compare(to) > 0) : [], then = to && (rows.findLast((r) => r.at.compare(to) <= 0)?.take ?? null);
  return tidy([...before, { at: from, take }, ...(to ? [{ at: to, take: then }] : []), ...after]);
}

type Edit = (source: string, all: A.Takes, file: Source) => Change[];
/** Changes the takes of a section one edit after the other. It gets its own copy of what it takes from another one. */
const each = (source: string, place: Where, edits: readonly Edit[]) => inTurn(source, [(s, f) => own(s, f, place), ...edits.map((e) => (s: string, f: Source) => e(s, takesOf(f, place) ?? refuse("gone"), f))]);
const compText = (rows: readonly Row[], text: (at: Ratio) => string) => `comp { ${rows.map((r) => `${text(r.at)} ${r.take ?? "_"}`).join("  ")} }`;
/** Writes another comp. */
export const compChange = (s: string, all: A.Takes, rows: readonly Row[], text: (at: Ratio) => string): Change[] => { const c = compIn(all), next = compText(rows.length > 1 && !rows[0].take ? rows.slice(1) : rows, text); return c ? replace(c, next) : append(s, all, next); };
const rowsEdit = (rows: readonly Row[], text: (at: Ratio) => string): Edit => (s, all) => compChange(s, all, rows, text);
export const setRows = (source: string, place: Where, rows: readonly Row[], text: (at: Ratio) => string) => each(source, place, [rowsEdit(rows, text)]);
/** Puts a file into a new take, after the others. */
export const addTake = (source: string, place: Where, name: string, line: string) => each(source, place, [(s, all) => {
  const last = listOf(all).at(-1), text = `take ${name} { ${line} }`;
  return last ? insert(last.to, `\n${/^[ \t]*/.exec(s.slice(s.lastIndexOf("\n", last.from - 1) + 1))![0]}${text}`) : append(s, all, text);
}]);
/** Takes a take out. Where it was heard is silence. */
export const dropTake = (source: string, place: Where, name: string, rows: readonly Row[], text: (at: Ratio) => string) => each(source, place, [(s, all) => strike(s, takeIn(all, name)), rowsEdit(tidy(rows.map((r) => (r.take === name ? { ...r, take: null } : r))), text)]);
export const renameTake = (source: string, place: Where, name: string, fresh: string) => each(source, place, [(_, all) => {
  if (listOf(all).some((t) => t.name.text === fresh)) return refuse("taken", fresh);
  return [...replace(takeIn(all, name).name, fresh), ...(compIn(all)?.items ?? []).flatMap((r) => (r.kind === "row" && r.take.text === name ? replace(r.take, fresh) : []))];
}]);
/** Moves the clips of a take to other places, in the order of the text. */
export const moveTake = (source: string, place: Where, name: string, to: readonly string[]) => each(source, place, to.map((at, n) => (_, all) => moveAudio(clipsOfTake(takeIn(all, name))[n] ?? refuse("gone"), at)));
/** Changes a setting of all the clips of a take. */
export const setTake = (source: string, place: Where, name: string, path: string, text: string | null) => each(source, place, clipsOfTake(takeIn(takesOf(parse(source).file, place) ?? refuse("gone"), name)).map((_, n) => (s, all) => setAudio(s, clipsOfTake(takeIn(all, name))[n], path, text)));
export const setCross = (source: string, place: Where, text: string | null) => each(source, place, [(s, all) => {
  const now = crossIn(all), comp = compIn(all);
  if (text === null) return now ? strike(s, now) : [];
  return now ? replace(now.value, text) : comp ? insert(comp.from, `crossfade: ${text}\n${/^[ \t]*/.exec(s.slice(s.lastIndexOf("\n", comp.from - 1) + 1))![0]}`) : append(s, all, `crossfade: ${text}`);
}]);

/** The next letter that no take has. */
export function freshTake(names: readonly string[]): string { for (let i = 0; ; i++) { const n = i < 26 ? String.fromCharCode(65 + i) : `T${i + 1}`; if (!names.includes(n)) return n; } }
/** Makes takes of clips, each from its own row on the screen. The first one is heard. `lists` are numbers of clips, and `start` is the first place there is. */
export const foldClips = (source: string, place: Where, lists: readonly (readonly number[])[], start = "1.1") => inTurn(source, [(s, f) => own(s, f, place), (s, f) => {
  const part = partAt(f, place), clips = clipsIn(part);
  if (part?.value.kind !== "pattern" || takesIn(part)) return refuse("cannot");
  const names: string[] = [], lines = lists.map((l) => { names.push(freshTake(names)); return `take ${names.at(-1)} { ${l.map((n) => textOf(s, clips[n] ?? refuse("gone"))).join("  ")} }`; });
  return append(s, part.value, `takes {\n  ${lines.join("\n  ")}\n  comp { ${start} ${names[0]} }\n}`);
}, ...lists.flat().sort((a, b) => b - a).map((n) => (s: string, f: Source) => {
  const part = partAt(f, place)!, clip = clipsIn(part)[n], block = blocksIn(part.value as A.Pattern).find((b) => b.items.includes(clip))!;
  return strike(s, block.items.length > 1 ? clip : block);
})]);
/** Puts clips in place of the takes, one for each part that is heard. `lines` are their texts. */
export const flattenTakes = (source: string, place: Where, lines: readonly string[]) => each(source, place, [(s, all, f) => {
  const part = partAt(f, place)!, block = blocksIn(part.value as A.Pattern).at(-1);
  if (!lines.length) return (part.value as A.Pattern).items.length > 1 ? strike(s, all) : place.section === null ? replace(all, "audio { }") : strike(s, part);
  if (block) return [...append(s, block, lines.join("\n")), ...strike(s, all)];
  const pad = /^[ \t]*/.exec(s.slice(s.lastIndexOf("\n", all.from - 1) + 1))![0];
  return replace(all, `audio {\n${lines.map((l) => `${pad}  ${l}\n`).join("")}${pad}}`);
}]);

/** Where a clip is in its section, from the start of that. */
export const placedIn = (song: Song, start: Ratio, c: Clip, n = 0): Placed => ({ n, at: c.start.minus(start), beats: beatsOf(song, c), sounds: c });
/** The clips that sound like a comp. `text` gives what a clip of the song says in the text. */
export function flattened(song: Song, start: Ratio, comp: Comp, text: (c: Clip) => string, place: (at: Ratio) => string): string[] {
  const from = start.value - song.start.value, seconds = (at: Ratio) => secondsAt(song, at.minus(song.start).value), beat = (s: number) => beatAfter(song, 0, s) - from, out: string[] = [];
  for (const p of partsOf(comp, seconds)) for (const c of comp.takes.find((t) => t.name === p.take)?.clips ?? []) {
    const at = placedIn(song, start, c), begin = secondsAt(song, from + at.at.value), end = begin + lasts(song, c, 0, at.beats);
    if (c.mute || begin >= p.to - 1e-6 || end <= p.from + 1e-6) continue;
    const low = p.from - p.rise > begin + 1e-6 ? fine(beat(p.from - p.rise)) : null, high = p.to + p.fall < end - 1e-6 ? fine(beat(p.to + p.fall)) : null;
    const list = cut(song, at, [low, high].filter((x) => x !== null)).filter((x) => (!low || x.at.compare(low) >= 0) && (!high || x.at.compare(high) < 0));
    const fade = (key: "fade_in" | "fade_out", x: Piece, half: number): Setting[] => { const f = Math.min(2 * half, Math.floor(lasts(song, c, x.at.minus(at.at).value, x.at.minus(at.at).value + x.beats) * 1e4) / 1e4); return [[`${key}.duration`, f ? timeText(f) : "0s"], [`${key}.curve`, f ? "equal_power" : null]]; };
    list.forEach((x, i) => out.push(clipText(text(c), place(x.at), [...x.settings, ...(low && !i ? fade("fade_in", x, p.rise) : []), ...(high && i === list.length - 1 ? fade("fade_out", x, p.fall) : [])])));
  }
  return out;
}
/** What the text says, from the start of the section. It is silent before the first line. */
export function rowsIn(all: A.Takes, placeOf: (text: string) => Ratio | undefined): Row[] {
  const rows = (compIn(all)?.items ?? []).flatMap((r) => { const at = r.kind === "row" ? placeOf(r.at.text) : undefined; return at && r.kind === "row" ? [{ at, take: r.take.text === "_" ? null : r.take.text }] : []; });
  return tidy(rows[0]?.at.n === 0 ? rows : [{ at: ZERO, take: null }, ...rows]);
}
/** Why a take cannot have a name, or null. */
export const checkTake = (name: string, names: readonly string[]): "taken" | "wrong" | null => (names.includes(name) ? "taken" : name === "_" || parse(`section A 1 { V { takes { take ${name} { 1.1 "audio/a.wv" } comp { 1.1 ${name} } } } }`).diagnostics.length ? "wrong" : null);
