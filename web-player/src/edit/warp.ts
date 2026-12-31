// Moves sounds of a clip in time with markers: which places of its file are heard at which beats (spec §64.6).
import { type Ratio, ZERO, ratio } from "../../../engine/compiler/ratio.ts";
import type { Clip, Song } from "../../../engine/compiler/song.ts";
import type { Onsets } from "../core/material/onsets.ts";
import { beatsFor, takenIn, tempoAt } from "../core/timing.ts";
import { FINE, type Pin, fine, once } from "./clips.ts";

/** A place in the part of the file that a clip plays, in seconds along its direction, and the beat where it is heard. */
export interface Knot { place: number; beat: Ratio }
/** Seconds that two markers are apart at least. */
export const APART = 0.02;
const SAME = 2e-6, size = (c: Clip) => c.to - c.from;
export const same = (a: number, b: number) => Math.abs(a - b) < SAME;
export const placeOf = (c: Clip, file: number) => (c.reverse ? c.to - file : file - c.from), fileOf = (c: Clip, place: number) => (c.reverse ? c.to - place : c.from + place);
export const knotsOf = (c: Clip): Knot[] => (c.warp ?? []).map((m) => ({ place: placeOf(c, m.source), beat: m.target }));
export const pinsOf = (c: Clip, knots: readonly Knot[]): Pin[] => knots.map((k) => ({ source: fileOf(c, k.place), target: k.beat }));
/** The clip with other markers, as it plays its part of the file once. */
const bare = (c: Clip, knots: readonly Knot[]): Clip => ({ ...once(c), warp: knots.length ? pinsOf(c, knots).map((p) => ({ ...p, at: c.sources[0] })) : undefined });
export const warped = (c: Clip, knots: readonly Knot[]): Clip => ({ ...c, warp: bare(c, knots).warp });
/** Where a place is heard when the clip plays once, in beats after its start. */
export const beatIn = (song: Song, c: Clip, knots: readonly Knot[], place: number) => beatsFor(song, bare(c, knots), place);
/** What is heard at a beat, exactly on the finest step, so that a new marker there moves nothing. */
const knotAt = (song: Song, c: Clip, knots: readonly Knot[], beat: number, round = Math.round): Knot => { const at = FINE.times(ratio(round(beat / FINE.value))); return { place: Math.min(size(c), +takenIn(song, bare(c, knots), at.value).toFixed(6)), beat: at }; };
const sorted = (knots: Knot[]) => knots.sort((a, b) => a.place - b.place);
/** Whether a marker only holds the end of the clip where it is. */
export const isEnd = (song: Song, c: Clip, knots: readonly Knot[], k: Knot) => k === knots.at(-1) && beatIn(song, c, knots, size(c)) - k.beat.value < 2.1 * FINE.value;
/** The same markers with one that holds the end of the clip. */
export function held(song: Song, c: Clip, knots: readonly Knot[]): Knot[] {
  const last = knots.at(-1);
  if (last && isEnd(song, c, knots, last)) return [...knots];
  const end = knotAt(song, c, knots, beatIn(song, c, knots, size(c)) + 1e-6, Math.floor);
  return end.place - (last?.place ?? 0) > 1e-3 ? [...knots, end] : [...knots];
}
/** Nothing is left of the markers when only the end is held, where it would be anyway. */
export function lean(song: Song, c: Clip, knots: readonly Knot[]): Knot[] {
  const [one] = knots;
  return knots.length === 1 && isEnd(song, c, knots, one) && Math.abs(beatIn(song, c, [], one.place) - one.beat.value) < FINE.value ? [] : [...knots];
}
/** Seconds of a beat in some part of the song: the fewest and the most. */
function beatSeconds(song: Song, from: number, to: number): [number, number] {
  const begin = song.start.value, at = [from, to - 1e-3, ...song.tempo.flatMap((t) => [t.from.value - begin, t.from.value - begin - 1e-3]).filter((b) => b > from && b < to)].map((b) => 60 / tempoAt(song, b));
  return [Math.min(...at), Math.max(...at)];
}
/** From where to where a place may be heard, so that no part gets less than half as long or more than twice. */
export function roomFor(song: Song, c: Clip, knots: readonly Knot[], place: number): [Ratio, Ratio] | null {
  const a = knots.findLast((k) => k.place < place - SAME) ?? { place: 0, beat: ZERO }, b = knots.find((k) => k.place > place + SAME), begin = c.start.value - song.start.value, l = place - a.place;
  const end = b?.beat.value ?? a.beat.value + (2 * l) / beatSeconds(song, begin + a.beat.value, begin + a.beat.value + 1)[0], [least, most] = beatSeconds(song, begin + a.beat.value, begin + end), r = b ? b.place - place : 0;
  const low = Math.max(a.beat.value + (0.5 * l) / least, b ? end - (2 * r) / most : 0), high = Math.min(a.beat.value + (2 * l) / most, b ? end - (0.5 * r) / least : Infinity);
  const from = Math.ceil(low / FINE.value - 1e-3), to = Math.floor(high / FINE.value + 1e-3);
  return from > to ? null : [FINE.times(ratio(from)), FINE.times(ratio(to))];
}
/** Puts a marker where a place is heard now. `place` is the one of the marker, which may be there already. */
export function pinned(song: Song, c: Clip, knots: readonly Knot[], place: number): { knots: Knot[]; place: number } {
  const near = knots.find((k) => Math.abs(k.place - place) < APART);
  if (near) return { knots: [...knots], place: near.place };
  const all = held(song, c, knots), k = knotAt(song, c, all, beatIn(song, c, all, place));
  return k.place < APART || k.place > size(c) - APART || all.some((x) => Math.abs(x.place - k.place) < APART / 2) ? { knots: [...knots], place: NaN } : { knots: sorted([...all, k]), place: k.place };
}
/** Hears a marker at another beat, as near to it as it can be. */
export function pulled(song: Song, c: Clip, knots: readonly Knot[], place: number, beat: Ratio): { knots: Knot[]; stopped: boolean } {
  const all = held(song, c, knots), room = roomFor(song, c, all, place);
  if (!room) return { knots: [...knots], stopped: true };
  const at = beat.compare(room[0]) < 0 ? room[0] : beat.compare(room[1]) > 0 ? room[1] : beat;
  return { knots: all.map((k) => (same(k.place, place) ? { ...k, beat: at } : k)), stopped: at !== beat };
}
/** Puts a marker on another sound, which stays where it is heard. */
export function slid(song: Song, c: Clip, knots: readonly Knot[], place: number, beat: number): { knots: Knot[]; place: number } {
  const i = knots.findIndex((k) => same(k.place, place)), low = (knots[i - 1]?.place ?? 0) + APART, high = (knots[i + 1]?.place ?? size(c)) - APART, k = knotAt(song, c, knots, beat);
  return i < 0 || k.place < low || k.place > high ? { knots: [...knots], place } : { knots: knots.with(i, k), place: k.place };
}
export const unpinned = (song: Song, c: Clip, knots: readonly Knot[], place: number) => lean(song, c, knots.filter((k) => !same(k.place, place)));
/** Hears a marker where its sound would be without it. */
export function eased(song: Song, c: Clip, knots: readonly Knot[], place: number): Knot[] {
  const rest = knots.filter((k) => !same(k.place, place)), at = beatIn(song, c, rest, place);
  return knots.map((k) => (same(k.place, place) ? { ...k, beat: fine(at) } : k));
}
/** Where sounds begin in the part of the file that a clip plays. `sense` is from 0 to 100. */
export function hitsIn(c: Clip, { at, strength }: Onsets, sense: number): { place: number; strength: number }[] {
  return [...at].flatMap((x, i) => { const place = placeOf(c, x); return strength[i] > 1 - sense / 100 && place > APART * 1.5 && place < size(c) - APART * 1.5 ? [{ place, strength: strength[i] }] : []; }).sort((a, b) => a.place - b.place);
}
/** Beats after the start of the clip where a place is heard: more than one in a loop. */
export function heardOf(song: Song, c: Clip, place: number, beats: number): number[] {
  const { loop } = c, out: number[] = [], add = (taken: number) => { const b = beatsFor(song, c, taken); if (b < beats + 1e-6) out.push(b); return b < beats; };
  if (!loop) { add(place); return out; }
  const [a, b] = [placeOf(c, loop.from), placeOf(c, loop.to)].sort((x, y) => x - y), round = b - a;
  if (place > b + SAME) { if (loop.count !== Infinity) add(place + (loop.count - 1) * round); } else if (place < a - SAME) add(place);
  else for (let n = 0; n < Math.min(loop.count, 4096) && add(place + n * round); n++);
  return out;
}
/** What `Quantize` asks for. */
export interface Even { /** Quarter notes. */ grid: number; /** From 0 to 100. */ power: number; /** Beats of the clip that it is for, or all of them. */ from?: Ratio; to?: Ratio }
/** Moves the sounds of a clip to the grid of the section, from where the file has them. The strong ones go first. */
export function evened(song: Song, c: Clip, at: Ratio, knots: readonly Knot[], hits: readonly { place: number; strength: number }[], { grid, power, from, to }: Even): { knots: Knot[]; count: number; left: number } {
  const now = held(song, c, knots), whole = now.at(-1)!, inside = (b: number) => (!from || b >= from.value - 1e-6) && (!to || b <= to.value + 1e-6), part = !!from && !!to;
  // Outside of a chosen range everything stays, and so do its ends.
  let out = now.filter((k) => k === whole || (part && !inside(k.beat.value)));
  if (part) { const old = now; for (const b of [from!, to!]) { const k = knotAt(song, c, old, b.value); if (k.place > APART && k.place < whole.place - APART && !out.some((x) => Math.abs(x.place - k.place) < APART)) out = sorted([...out, k]); } }
  const plain = beatIn(song, c, [], whole.place), scale = whole.beat.value / plain;
  let [count, left] = [0, 0];
  for (const { place } of [...hits].sort((a, b) => b.strength - a.strength)) {
    if (part && !inside(beatIn(song, c, now, place))) continue;
    if (out.some((k) => Math.abs(k.place - place) < APART)) continue;
    const own = beatIn(song, c, [], place) * scale, want = at.value + own, goal = fine(own + ((Math.round(want / grid) * grid - want) * power) / 100), room = roomFor(song, c, out, place);
    if (!room || goal.compare(room[0]) < 0 || goal.compare(room[1]) > 0 || out.some((k) => !k.beat.compare(goal))) { left++; continue; }
    out = sorted([...out, { place: +place.toFixed(6), beat: goal }]); count++;
  }
  return { knots: lean(song, c, out), count, left };
}
