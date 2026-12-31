// Puts what was recorded into a track with places of the song, and moves its sound (spec §41.1, §64.10).
import type * as A from "../../../engine/compiler/ast.ts";
import { type Ratio, ZERO } from "../../../engine/compiler/ratio.ts";
import type { Clip, Song } from "../../../engine/compiler/song.ts";
import { beatsOf, secondsAt } from "../core/timing.ts";
import { type Where, addClips, clipsIn, lengthText, setAudio, valueIn } from "./audio.ts";
import { inTurn } from "./check.ts";
import { cut, fine, muted, putPieces, timeText } from "./clips.ts";
import { songGround } from "./ground.ts";
import { addTake, assign, clipsOfTake, foldClips, freshTake, listOf, placedIn, rowsIn, setRows, takeIn, takesIn } from "./takes.ts";
import { type Change, append, insert, refuse } from "./text.ts";
import { type Song as File, songPart } from "./tree.ts";

/** A clip of a recording, in quarter notes from the start of the song. */
export interface Sounded { path: string; at: Ratio; beats: Ratio; /** Seconds. */ start: number; rise?: number; fall?: number }
/** What was recorded in one go through the song. */
export type Take = readonly Sounded[];
interface Part { from: Ratio; to: Ratio }
const spanOf = (take: Take): Part => { const last = take.at(-1)!; return { from: take[0].at, to: last.at.plus(last.beats) }; }, meet = (a: Part, b: Part) => a.from.compare(b.to) < 0 && b.from.compare(a.to) < 0;
const fade = (name: string, seconds: number | undefined) => (seconds ? `  ${name} { duration: ${timeText(seconds)} }` : "");
const bodyOf = (c: Sounded) => `${JSON.stringify(c.path)} { source_start: ${timeText(c.start)}  length: ${lengthText(c.beats)}${fade("fade_in", c.rise)}${fade("fade_out", c.fall)} }`;

/** Puts takes over what is there. Nothing that was there goes away, and the new sound is heard where it was recorded. */
export function addRecording(source: string, file: File, song: Song, track: string, takes: readonly Take[]): Change[] {
  const place: Where = { section: null, track }, part = songPart(file, track), t = song.tracks.find((x) => x.name === track), ground = songGround(song), text = (at: Ratio) => ground.text(at), line = (take: Take) => take.map((c) => `${text(c.at)} ${bodyOf(c)}`).join("  ");
  if (!part || !t || !takes.length || takes.some((x) => !x.length)) return refuse("gone");
  const partOf = (c: Clip | undefined, node: A.Clip): Part | null => { const at = ground.place(node.at.text); return at ? { from: at, to: c ? at.plus(fine(Math.min(beatsOf(song, c), 1e6))) : at } : null; };
  const clips = clipsIn(part), sounds = clips.map((n) => t.clips.find((c) => c.sources[0].from === n.from)), there = clips.map((n, i) => partOf(sounds[i], n)), all = takesIn(part), one = takes.length === 1 ? spanOf(takes[0]) : null;
  if (!all && one && !there.some((p) => p && meet(p, one))) return addClips(source, place, takes[0].map((c) => ({ at: text(c.at), text: bodyOf(c) })));
  if (all) {
    const names = listOf(all).map((x) => x.name.text), comp = t.comps[0], free = one ? names.find((name) => !clipsOfTake(takeIn(all, name)).some((n) => { const p = partOf(comp?.takes.find((x) => x.name === name)?.clips.find((c) => c.sources[0].from === n.from), n); return p && meet(p, one); })) : undefined;
    const edits: ((s: string, f: File) => Change[])[] = [], covers = takes.map(spanOf);
    // What stands beside the takes would sound along with the new one.
    const over = clips.flatMap((_, i) => { const c = sounds[i], p = there[i], span = p && covers.find((x) => meet(p, x)); return c && p && span ? [[i, cut(song, placedIn(song, song.start, c, i), [span.from, span.to]).map((x) => { const y = x.at.compare(span.from) >= 0 && x.at.compare(span.to) < 0 ? muted(x, true) : x; return { at: text(y.at), settings: y.settings }; })] as const] : []; });
    if (over.length) edits.push((s) => putPieces(s, place, new Map(over)));
    let rows = rowsIn(all, ground.place);
    takes.forEach((take, i) => {
      const span = covers[i], name = free ?? freshTake(names);
      if (free) edits.push((s, f) => { const last = clipsOfTake(takeIn(takesIn(songPart(f, track))!, name)).at(-1), node = takeIn(takesIn(songPart(f, track))!, name); return last ? insert(last.to, `  ${line(take)}`) : append(s, node, line(take)); });
      else { names.push(name); edits.push((s) => addTake(s, place, name, line(take))); }
      rows = assign(rows, name, span.from, span.to);
    });
    return inTurn(source, [...edits, (s) => setRows(s, place, rows, text)]);
  }
  if (clips.length) {
    return inTurn(source, [(s) => foldClips(s, place, [clips.map((_, i) => i)], text(ZERO)), (s, f) => { const names = ["A"]; let rows = rowsIn(takesIn(songPart(f, track))!, ground.place); const edits = takes.map((take) => { const name = freshTake(names), { from, to } = spanOf(take); names.push(name); rows = assign(rows, name, from, to); return (x: string) => addTake(x, place, name, line(take)); }); return inTurn(s, [...edits, (x) => setRows(x, place, rows, text)]); }]);
  }
  const names: string[] = [];
  let rows: ReturnType<typeof assign> = [{ at: ZERO, take: null }];
  const lines = takes.map((take) => { const name = freshTake(names), { from, to } = spanOf(take); names.push(name); rows = assign(rows, name, from, to); return `  take ${name} { ${line(take)} }`; }), heard = rows[0].take === null && rows.length > 1 ? rows.slice(1) : rows;
  return append(source, part.value, `takes {\n${lines.join("\n")}\n  comp { ${heard.map((r) => `${text(r.at)} ${r.take ?? "_"}`).join("  ")} }\n}`);
}

/** Every clip of a track, also those of its takes, with what the compiler made of it. */
export function clipsOfTrack(file: File, song: Song, track: string): { node: A.Clip; sounds: Clip; take: string | null }[] {
  const part = songPart(file, track), t = song.tracks.find((x) => x.name === track), all = takesIn(part);
  if (!part || !t) return [];
  const find = (nodes: readonly A.Clip[], list: readonly Clip[], take: string | null) => nodes.flatMap((node) => { const sounds = list.find((c) => c.sources[0].from === node.from); return sounds ? [{ node, sounds, take }] : []; });
  return [...find(clipsIn(part), t.clips, null), ...(all ? listOf(all).flatMap((x) => find(clipsOfTake(x), t.comps[0]?.takes.find((y) => y.name === x.name.text)?.clips ?? [], x.name.text)) : [])];
}
/** Milliseconds that the sound of a clip came late, by where its file would begin without that. `at` is the beat of the first sound of the file. */
export const lateOf = (song: Song, c: Clip, origin: { zero: number; at: number }) => Math.round((c.from - (secondsAt(song, c.start.minus(song.start).value) - secondsAt(song, origin.at)) - origin.zero) * 1000);
/** Lets the sound of some files come earlier. The clips stay where they are. */
export function moveSound(source: string, file: File, song: Song, track: string, wanted: (path: string, take: string | null) => boolean, seconds: number): Change[] {
  const all = clipsOfTrack(file, song, track).filter(({ node, take }) => wanted(node.file.value.normalize("NFC"), take));
  if (!all.length) return refuse("gone");
  if (all.some(({ sounds: c }) => c.from + seconds < 0 || c.from + seconds >= c.audio.frames / c.audio.sampleRate)) return refuse("outside");
  return all.flatMap(({ node, sounds: c }) => {
    const start = setAudio(source, node, "source_start", timeText(c.from + seconds));
    return valueIn(node, "source_end") ? [...start, ...setAudio(source, node, "source_end", timeText(Math.min(c.audio.frames / c.audio.sampleRate, c.to + seconds)))] : start;
  });
}
