// Places audio files in the parts of a section and changes how they play (spec §41, §64).
import type * as A from "../../../engine/compiler/ast.ts";
import { type Ratio, ratio } from "../../../engine/compiler/ratio.ts";
import { inTurn } from "./check.ts";
import { putIn } from "./settings.ts";
import { clipText, setClip } from "./structure.ts";
import { type Change, append, insert, refuse, replace, strike, textOf } from "./text.ts";
import { type Part, type Song, channelOf, partIn, sectionOf, songPart, walk, writtenPart } from "./tree.ts";

/** What has the clips: a part of a section, or without a section the track itself, which has them at places of the song. */
export interface Where { section: string | null; track: string }
/** What stands at a place itself. */
export const partAt = (file: Song, { section, track }: Where): Part | undefined => (section === null ? songPart(file, track) : partIn(sectionOf(file, section), track));
/** What is heard at a place, also from another section. */
export const heardAt = (file: Song, { section, track }: Where): Part | undefined => (section === null ? songPart(file, track) : writtenPart(file, section, track)?.part);
export const blocksIn = (p: A.Pattern) => p.items.filter((i): i is Extract<A.Common, { kind: "audio" }> => i.kind === "audio");
export const clipsIn = (part: Part | undefined): A.Clip[] => (part?.value.kind === "pattern" ? blocksIn(part.value).flatMap((b) => b.items.filter((c) => c.kind === "clip")) : []);
/** A part without anything that a sound would play. */
export const onlyAudio = (p: A.Pattern) => p.items.length > 0 && p.items.every((i) => i.kind === "audio" || i.kind === "takes");
/** The clips that a section plays, also those of another section, in the order of the text. */
export const clipsOf = (file: Song, place: Where): A.Clip[] => clipsIn(heardAt(file, place));

/** `bar.beat` of a place in a section, with what is left as a part of a whole note. */
export function placeText(at: Ratio, bar: Ratio, beat: Ratio): string {
  const b = at.over(bar).floor(), inside = at.minus(bar.times(ratio(b))), step = inside.over(beat).floor(), rest = inside.minus(beat.times(ratio(step)));
  return `${b + 1}.${step + 1}${rest.n ? `+${lengthText(rest)}` : ""}`;
}
/** Quarter notes as a part of a whole note, like `3/8`. */
export function lengthText(beats: Ratio): string { const { n, d } = beats.over(ratio(4)); return `${n}/${d}`; }

/** Gives a section the audio of its own that it takes from another place. The clips keep their order. */
export function own(source: string, file: Song, { section, track }: Where): Change[] {
  if (section === null) return [];
  const from = writtenPart(file, section, track);
  return !from || from.part === partIn(sectionOf(file, section), track) ? [] : setClip(source, file, section, track, clipText(source, file, from.section.name.text, from.part.name.text)!);
}
type Edit = (source: string, clips: readonly A.Clip[], file: Song) => Change[];
/** Changes the clips of a section one after the other. `drop` are numbers of clips to take out before that. */
export const each = (source: string, place: Where, edits: readonly Edit[], drop: readonly number[] = []) => inTurn(source, [(s, f) => own(s, f, place), ...edits.map((e) => (s: string, f: Song) => e(s, clipsOf(f, place), f)), ...without(place, drop)]);
const without = (place: Where, which: readonly number[]) => [...which].sort((a, b) => b - a).map((n) => (s: string, f: Song) => removeAudio(s, f, place, clipsOf(f, place)[n] ?? refuse("gone")));
const put = (source: string, file: Song, place: Where, line: string): Change[] => {
  const part = partAt(file, place), { section, track } = place;
  if (!part) return section === null ? append(source, channelOf(file, track), `audio {\n  ${line}\n}`) : append(source, sectionOf(file, section), `${track} {\n  audio {\n    ${line}\n  }\n}`);
  if (part.value.kind !== "pattern") return refuse("copied");
  const block = blocksIn(part.value).at(-1);
  return block ? append(source, block, line) : append(source, part.value, `audio {\n  ${line}\n}`);
};
/** Puts a file at `1.1`, after the clips that are there. */
export const addAudio = (source: string, place: Where, at: string, path: string): Change[] => each(source, place, [(s, _, f) => put(s, f, place, `${at} ${JSON.stringify(path)}`)]);
/** Moves clips, by their number in the part. */
export const moveClips = (source: string, place: Where, to: ReadonlyMap<number, string>): Change[] => each(source, place, [...to].map(([n, at]) => (_, clips) => moveAudio(clips[n] ?? refuse("gone"), at)));
/** What a clip says after its place. */
export const bodyOf = (source: string, clip: A.Clip) => source.slice(clip.file.from, clip.to);
/** Adds clips. `text` is what each says after its place. */
export const addClips = (source: string, place: Where, clips: readonly { at: string; text: string }[]): Change[] => each(source, place, clips.map(({ at, text }) => (s, _, f) => put(s, f, place, `${at} ${text}`)));
export const removeClips = (source: string, place: Where, which: readonly number[]): Change[] => each(source, place, [], which);
/** Changes the place and settings of one clip. */
export const trimClip = (source: string, place: Where, n: number, at: string | null, settings: readonly (readonly [string, string | null])[]): Change[] => each(source, place, [...(at === null ? [] : [(_: string, clips: readonly A.Clip[]) => moveAudio(clips[n], at)]), ...settings.map(([path, text]) => (s: string, clips: readonly A.Clip[]) => setAudio(s, clips[n], path, text))]);
/** Takes a clip out, and what has nothing else in it. A track keeps its last block, so that it stays one with places of the song. */
export function removeAudio(source: string, file: Song, place: Where, clip: A.Clip): Change[] {
  const part = partAt(file, place), block = part?.value.kind === "pattern" ? blocksIn(part.value).find((b) => b.items.includes(clip)) : undefined;
  if (!block) return refuse("gone");
  return strike(source, block.items.length > 1 ? clip : (part!.value as A.Pattern).items.length > 1 ? block : place.section === null ? clip : part!);
}
export const moveAudio = (clip: A.Clip, at: string): Change[] => (/^\d+\.\d+(?:[+-].+)?$/.test(at) ? replace(clip.at, at) : refuse("word", at));

/** Blocks inside a clip, and what each of them cannot be without. */
const NEEDS: Record<string, string> = { fade_in: "duration", fade_out: "duration", loop: "repeat" };
const find = (s: A.Clip["settings"], name: string) => s?.items.find((i): i is A.Setting<A.Warp> => i.kind === "setting" && i.name.text === name);
/** The value of `gain`, or of `fade_in.duration`. */
export function valueIn(clip: A.Clip, path: string): A.Span | undefined {
  const [word, key] = path.split("."), v = find(clip.settings, word)?.value;
  return key ? (v?.kind === "settings" ? find(v, key)?.value : undefined) : v;
}
export function setAudio(source: string, clip: A.Clip, path: string, text: string | null): Change[] {
  const [word, key] = path.split("."), { settings } = clip, found = find(settings, word), block = key && found?.value.kind === "settings" ? found.value : undefined;
  if (key && block && (text !== null || (key !== NEEDS[word] && block.items.length > 1))) return putIn(source, block, key, text);
  if (text === null) return key && block && key !== NEEDS[word] && !find(block, key) ? [] : settings ? putIn(source, settings, word, null, clip) : [];
  const said = key ? `${word} { ${key}: ${text} }` : word === "warp" ? `warp ${text}` : `${word}: ${text}`;
  if (!settings) return insert(clip.to, ` { ${said} }`);
  if (!key && (found || word !== "warp")) return putIn(source, settings, word, text);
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
