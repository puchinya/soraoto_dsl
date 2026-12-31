// Where what was recorded lies in the song. The clock of the output counts both the song and the input, so nothing is guessed here.
import { type Ratio, ratio } from "../../../../engine/compiler/ratio.ts";

/** Seconds that a file has before and after what is heard of it, so that its sound can be moved. */
export const LEAD = 1, TAIL = 0.5;
/** Frames that the output takes at once. A break in the song is as long. */
export const BLOCK = 128;
/** Seconds in which one file of a long recording fades into the next one. */
const JOIN = 0.01, FINE = 960;

/** Beats of the song and samples of its sound. */
export interface Clock { sampleAt(beat: number): number; beatAt(sample: number): number }
export interface Run {
  rate: number;
  /** The frame of the output with the first sound of the song. */
  start: number;
  /** Beats from the first sound: where it began, what it repeats, and the end of the song. */
  from: number; loop: { from: number; to: number } | null; end: number;
  /** Where the song stood still, and for how many frames. */
  slips: readonly { frame: number; by: number }[];
}
/** A part of the song that went on without a break. `from` is the frame where it began. */
export interface Piece { at: number; to: number; from: number }
/** What was recorded up to a frame, once for each time that the song went through. */
export function passesOf({ start, from, loop, end, slips }: Run, clock: Clock, until: number): Piece[][] {
  const passes: Piece[][] = [[]], stop = loop && from < loop.to ? loop.to : end, last = clock.sampleAt(stop);
  let frame = start, beat = from, sample = clock.sampleAt(from), n = 0;
  while (frame < until) {
    const slip = slips[n], done = frame + last - sample, next = Math.min(done, until, slip ? Math.max(frame, slip.frame) : Infinity), to = next === done ? stop : clock.beatAt(sample + next - frame);
    if (next > frame) passes.at(-1)!.push({ at: beat, to, from: frame });
    sample += next - frame;
    [frame, beat] = [next, to];
    if (slip && next === Math.max(frame, slip.frame) && next < until && next !== done) { frame += slip.by; n++; continue; }
    if (next !== done || !loop || stop !== loop.to || loop.to <= loop.from) break;
    [beat, sample] = [loop.from, clock.sampleAt(loop.from)];
    passes.push([]);
  }
  return passes.filter((p) => p.length);
}

/** What a file is heard as. `zero` are the seconds of the file at the start of the clip when nothing came late. */
export interface Heard { at: Ratio; beats: Ratio; zero: number; /** Seconds of the fades into the file before and after it. */ rise?: number; fall?: number }
/** Frames of the output that become one file. */
export interface Cut { from: number; to: number; clips: Heard[] }
const fine = (n: number) => ratio(n, FINE);
/** The files of one pass. None has more than `most` frames, and a long one is cut at the start of a bar. */
export function filesOf(pieces: readonly Piece[], rate: number, clock: Clock, most: number, bars: readonly number[]): Cut[] {
  const lead = Math.round(LEAD * rate), tail = Math.round(TAIL * rate), out: Cut[] = [], endOf = (p: Piece) => p.from + clock.sampleAt(p.to) - clock.sampleAt(p.at);
  let rest = [...pieces], joined = 0;
  while (rest.length) {
    const from = Math.round(rest[0].from) - lead, room = from + most - tail;
    let own = rest, fall = 0;
    rest = [];
    if (endOf(own.at(-1)!) > room) {
      const i = own.findLastIndex((p) => p.from < room), p = own[i], frameOf = (b: number) => p.from + clock.sampleAt(b) - clock.sampleAt(p.at), first = own[0].at;
      // Without a bar in reach it is cut at any place.
      const bar = bars.findLast((b) => b > p.at + 1e-6 && b < p.to - 1e-6 && frameOf(b) <= room && b > first), beat = bar ?? (i > 0 && endOf(p) > room ? p.at : Math.floor(clock.beatAt(clock.sampleAt(p.at) + Math.min(room, endOf(p)) - p.from) * FINE) / FINE);
      if (beat > p.at + 1e-6) { rest = [{ at: beat, to: p.to, from: frameOf(beat) }, ...own.slice(i + 1)]; own = [...own.slice(0, i), { ...p, to: beat }]; fall = JOIN; } else { rest = own.slice(i); own = own.slice(0, i); }
    }
    const clips = own.map((p, i): Heard => {
      // A clip begins on the finest grid, and the rest of the way is in the file.
      const a = Math.floor(p.at * FINE + 1e-4), at = a / FINE, skew = (clock.sampleAt(p.at) - clock.sampleAt(at)) / rate, over = fall && i === own.length - 1 ? Math.max(1, Math.ceil((clock.beatAt(clock.sampleAt(p.to) + fall * rate) - p.to) * FINE)) : 0, b = Math.max(a + 1, Math.round(p.to * FINE));
      const clip: Heard = { at: fine(a), beats: fine(b - a + over), zero: (p.from - from) / rate - skew };
      if (joined && !i) clip.rise = joined;
      if (over) clip.fall = (clock.sampleAt((b + over) / FINE) - clock.sampleAt(b / FINE)) / rate;
      return clip;
    });
    out.push({ from, to: Math.round(endOf(own.at(-1)!)) + tail, clips });
    joined = clips.at(-1)!.fall ?? 0;
  }
  return out;
}
