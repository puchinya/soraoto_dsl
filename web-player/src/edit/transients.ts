// The places where a clip is split at its transients: what is found in its file, and what the user makes of it before the split.
import { type Ratio, ratio } from "../../../engine/compiler/ratio.ts";
import type { Song } from "../../../engine/compiler/song.ts";
import type { Onsets } from "../core/material/onsets.ts";
import { beatsFor } from "../core/timing.ts";
import { type Placed, type Range, fine, lasts } from "./clips.ts";

/** A place in the section where a sound begins, and how strong that is, from 0 to 1. */
export interface Attack { at: Ratio; strength: number }
/** The markers of a clip. `own` are those that the user put there, and `off` those of the file that the user took away. */
export interface Markers { range: Range; /** From 0 to 100. */ sense: number; own: readonly Ratio[]; off: readonly Ratio[] }

/** Beats that two markers are apart at least. */
const APART = ratio(1, 32);
/** Seconds beside the ends of the range where nothing is split by itself: what is left would only be a scrap. */
const EDGE = 0.05;
export const SENSE = 50;

/** Where the sounds of a file begin in a clip of a section, also in each pass of a loop. */
export function attacksIn(song: Song, clip: Placed, { at, strength }: Onsets): Attack[] {
  const { sounds: c } = clip, { loop } = c, out: Attack[] = [], end = clip.beats;
  // The part of the file that goes round, along the direction of the clip.
  const [a, b] = !loop ? [Infinity, Infinity] : c.reverse ? [c.to - loop.to, c.to - loop.from] : [loop.from - c.from, loop.to - c.from], size = b - a;
  const add = (taken: number, s: number) => { const beats = beatsFor(song, c, taken); if (beats < end) out.push({ at: fine(clip.at.value + beats), strength: s }); return beats < end; };
  at.forEach((x, i) => {
    if (x < c.from || x >= c.to) return;
    const place = c.reverse ? c.to - x : x - c.from, s = strength[i];
    if (!loop || place < a) add(place, s);
    else if (place >= b) { if (loop.count !== Infinity) add(place + (loop.count - 1) * size, s); }
    else for (let n = 0; n < loop.count && add(place + n * size, s); n++);
  });
  return out.sort((x, y) => x.at.compare(y.at));
}

const has = (list: readonly Ratio[], at: Ratio) => list.some((x) => !x.compare(at)), sorted = (list: Ratio[]) => list.sort((a, b) => a.compare(b)), between = (a: Ratio, b: Ratio) => (a.compare(b) < 0 ? b.minus(a) : a.minus(b));
/** Where the clip is split now, in order. */
export function marksOf(song: Song, clip: Placed, { range: { from, to }, sense, own, off }: Markers, attacks: readonly Attack[]): Ratio[] {
  const begin = clip.at.value, c = clip.sounds, out: Ratio[] = [];
  for (const { at, strength } of attacks) {
    if (strength <= 1 - sense / 100 || at.compare(from) <= 0 || at.compare(to) >= 0 || has(off, at) || [...own, ...out.slice(-1)].some((x) => between(x, at).compare(APART) < 0)) continue;
    if (lasts(song, c, from.value - begin, at.value - begin) >= EDGE && lasts(song, c, at.value - begin, to.value - begin) >= EDGE) out.push(at);
  }
  return sorted([...out, ...own]);
}
export function addMark(m: Markers, marks: readonly Ratio[], at: Ratio): Markers {
  const { from, to } = m.range;
  return [from, to, ...marks].some((x) => between(x, at).compare(APART) < 0) || at.compare(from) < 0 || at.compare(to) > 0 ? m : { ...m, own: [...m.own, at] };
}
export const dropMark = (m: Markers, at: Ratio): Markers => (has(m.own, at) ? { ...m, own: m.own.filter((x) => x.compare(at)) } : { ...m, off: [...m.off, at] });
/** Puts a marker somewhere else, between its neighbours. `at` is where it is then. */
export function moveMark(m: Markers, marks: readonly Ratio[], from: Ratio, to: Ratio): { markers: Markers; at: Ratio } {
  const i = marks.findIndex((x) => !x.compare(from)), low = (marks[i - 1] ?? m.range.from).plus(APART), high = (marks[i + 1] ?? m.range.to).minus(APART);
  if (low.compare(high) > 0) return { markers: m, at: from };
  const at = to.compare(low) < 0 ? low : to.compare(high) > 0 ? high : to, left = dropMark(m, from);
  return at.compare(from) ? { markers: { ...left, own: [...left.own, at] }, at } : { markers: m, at: from };
}
/** What is between the markers. */
export function slicesOf({ range }: Markers, marks: readonly Ratio[]): Range[] { const all = [range.from, ...marks, range.to]; return marks.length ? all.slice(1).map((to, i) => ({ from: all[i], to })) : [range]; }
