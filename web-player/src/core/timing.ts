// Where a beat is in a song: its bar, its section and its second. Beats count from the first sound.
import { between } from "../../../engine/compiler/automation.ts";
import { soundOf } from "../../../engine/compiler/plan.ts";
import type { Ratio } from "../../../engine/compiler/ratio.ts";
import type { Clip, Comp, PlayedSection, Song } from "../../../engine/compiler/song.ts";
import { type Pace, type Step, heardAt, stepsOf, takenAt } from "../../../engine/compiler/warp.ts";

export const lengthOf = (song: Song) => song.end.minus(song.start).value;
/** First beat of a section, and the one after its end. */
export const spanOf = (song: Song, s: PlayedSection) => ({ from: s.start.minus(song.start).value, to: s.end.minus(song.start).value });
const TINY = 1e-6;
export function sectionAt(song: Song, beat: number): number {
  const at = beat + song.start.value + TINY;
  return song.sections.findIndex((s) => at >= s.start.value && at < s.end.value);
}
export const meterAt = (song: Song, beat: number) => song.meters.findLast((m) => m.at.value <= beat + song.start.value + TINY) ?? song.meters[0] ?? { bar: 1, at: { value: 0 }, numerator: 4, denominator: 4 };
/** `bar` and `beat` count from 1. A pickup is in bar 0. */
export function placeAt(song: Song, beat: number) {
  const m = meterAt(song, beat), one = 4 / m.denominator, passed = (beat + song.start.value - m.at.value) / one + TINY, bar = Math.floor(passed / m.numerator);
  return { bar: m.bar + bar, beat: Math.floor(passed - bar * m.numerator) + 1 };
}
/** The beat where a bar and a beat in it are, the other way round from `placeAt`. It stays inside of the song. */
export function beatAt(song: Song, bar: number, beat = 1): number {
  const m = song.meters.findLast((m) => m.bar <= bar) ?? meterAt(song, 0), at = m.at.value + ((bar - m.bar) * m.numerator + Math.max(1, Math.min(m.numerator, beat)) - 1) * (4 / m.denominator) - song.start.value;
  return Math.max(0, Math.min(lengthOf(song) - 1e-3, at));
}
export const tempoAt = (song: Song, beat: number) => { const at = beat + song.start.value + TINY, s = song.tempo.findLast((t) => t.from.value <= at) ?? song.tempo[0]; return s ? between(s.a, s.b, Math.min(1, (at - s.from.value) / Math.max(TINY, s.to.value - s.from.value)), s.ease) : 120; };

const clocks = new WeakMap<Song, (beat: number) => number>();
/** Seconds from the first sound. */
export function secondsAt(song: Song, beat: number): number {
  let clock = clocks.get(song);
  if (!clock) {
    // Knots along the tempo. A ramp has 32 of them.
    const beats = [0], seconds = [0], end = lengthOf(song), stops = new Set<number>([0, end]);
    for (const s of song.tempo) { const a = s.from.value - song.start.value, b = s.to.value - song.start.value; for (let i = 0, n = s.a === s.b || s.ease === "step" ? 1 : 32; i <= n; i++) stops.add(a + ((b - a) * i) / n); }
    for (const b of [...stops].filter((b) => b > 0 && b <= end).sort((a, b) => a - b)) { const from = beats.at(-1)!; seconds.push(seconds.at(-1)! + ((b - from) * 60) / tempoAt(song, (from + b) / 2)); beats.push(b); }
    clock = (beat) => { let i = beats.findLastIndex((b) => b <= beat); i = Math.max(0, Math.min(i, beats.length - 2)); const [a, b] = [beats[i], beats[i + 1]]; return b === undefined ? (beat * 60) / tempoAt(song, 0) : seconds[i] + ((beat - a) / (b - a)) * (seconds[i + 1] - seconds[i]); };
    clocks.set(song, clock);
  }
  return clock(beat);
}
/** The beat after some seconds from another beat. */
export function beatAfter(song: Song, from: number, seconds: number): number {
  const goal = secondsAt(song, from) + seconds;
  let low = from, high = from + 1;
  while (secondsAt(song, high) < goal) { low = high; high = from + (high - from) * 2; }
  for (let i = 0; i < 50 && high - low > 1e-9; i++) { const mid = (low + high) / 2; if (secondsAt(song, mid) < goal) low = mid; else high = mid; }
  return high;
}
const steps = new WeakMap<Clip, { song: Song; pace: Pace; steps: Step[] }>();
/** The places where the speed of a warped clip changes. An endless loop has them for as long as anyone looks. */
export function warpOf(song: Song, c: Clip) {
  let own = steps.get(c);
  if (own?.song !== song) {
    const from = c.start.value - song.start.value, begin = secondsAt(song, from), pace: Pace = { seconds: (b) => secondsAt(song, from + b) - begin, beats: (s) => beatAfter(song, from, s) - from };
    steps.set(c, own = { song, pace, steps: stepsOf(c, pace, c.loop?.count === Infinity ? (c.length?.value ?? 0) + 1024 : Infinity) });
  }
  return own;
}
/** Seconds of its file that a clip uses in its first `beats`. */
export function takenIn(song: Song, c: Clip, beats: number): number {
  if (c.warp && beats > 0) { const w = warpOf(song, c); return takenAt(w.steps, w.pace, beats); }
  const from = c.start.value - song.start.value;
  return c.sourceTempo ? (beats * 60) / c.sourceTempo.bpm : (secondsAt(song, from + beats) - secondsAt(song, from)) / c.stretch;
}
/** Beats after which a clip has used some seconds of its file. */
export function beatsFor(song: Song, c: Clip, taken: number): number {
  if (c.warp) { const w = warpOf(song, c); return heardAt(w.steps, w.pace, taken); }
  const from = c.start.value - song.start.value;
  return c.sourceTempo ? (taken * c.sourceTempo.bpm) / 60 : beatAfter(song, from, taken * c.stretch) - from;
}
/** Beats that a clip sounds. `whole` leaves out the length that is written. */
export function beatsOf(song: Song, c: Clip, whole = false): number {
  const seconds = soundOf(c);
  return Math.min(whole ? Infinity : c.length?.value ?? Infinity, seconds === Infinity ? Infinity : beatsFor(song, c, seconds));
}
/** What is heard of a comp, in beats from the first sound of the song. */
export function heardOf(song: Song, comp: Comp): { clip: Clip; take: string; from: number; to: number }[] {
  const beat = (r: Ratio) => r.minus(song.start).value;
  return comp.rows.flatMap(({ at, take }, i) => (comp.takes.find((t) => t.name === take)?.clips ?? []).flatMap((clip) => { const begin = beat(clip.start), from = Math.max(begin, beat(at)), to = Math.min(begin + beatsOf(song, clip), i + 1 < comp.rows.length ? beat(comp.rows[i + 1].at) : Infinity); return to > from + TINY && !clip.mute ? [{ clip, take: take!, from, to }] : []; }));
}
export const clockText = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60)}:${String(Math.floor(Math.max(0, seconds) % 60)).padStart(2, "0")}`;

const events = new WeakMap<Song, Map<string, Song["tracks"][number]["events"][]>>();
/** What a track plays in each played section. */
export function eventsIn(song: Song, track: string, section: number) {
  let all = events.get(song);
  if (!all) {
    all = new Map();
    for (const t of song.tracks) {
      const lists: typeof t.events[] = song.sections.map(() => []);
      for (const e of t.events) { let i = song.sections.findIndex((s) => e.start.value < s.end.value - TINY); if (i < 0) i = lists.length - 1; lists[i]?.push(e); }
      all.set(t.name, lists);
    }
    events.set(song, all);
  }
  return all.get(track)?.[section] ?? [];
}
