// Where the sound of an audio clip is heard: its markers, its loop, and its speed between them (spec §64.5, §64.6).
import type { Clip } from "./song.ts";

/** The clock of the song, from the start of a clip. */
export interface Pace { /** Seconds after some beats. */ seconds(beats: number): number; /** Beats after some seconds. */ beats(seconds: number): number }
/** A place where the speed of the sound may change. */
export interface Step {
  /** Beats after the start of the clip. */
  beat: number;
  /** Seconds of sound that the clip used until there. */
  taken: number;
  /** Whether the sound goes along the clock until there, and not along the beats. */
  clock: boolean;
  /** The marker that ends this part, by its number. */
  marker?: number;
}
/** Steps that a clip has at most. Only a loop that goes round very often has more. */
export const MOST_STEPS = 20_000;

/** The places where the speed changes, up to some beats, or as far as the sound goes. */
export function stepsOf(c: Clip, pace: Pace, most = Infinity): Step[] {
  const { from, to, reverse, loop, warp = [], stretch } = c, own = c.sourceTempo?.bpm, size = to - from, out: Step[] = [{ beat: 0, taken: 0, clock: false }];
  const place = (file: number) => (reverse ? to - file : file - from), marks = [{ place: 0, beat: 0 }, ...warp.map((m) => ({ place: place(m.source), beat: m.target.value }))];
  const full = () => out.length >= MOST_STEPS || out.at(-1)!.beat >= most;
  /** Plays from one place of the region to a later one. */
  const run = (a: number, b: number) => {
    for (let i = 1; i <= marks.length && !full(); i++) {
      const low = marks[i - 1], high = marks[i], x = Math.max(a, low.place), y = Math.min(b, high?.place ?? size), { beat, taken } = out.at(-1)!;
      if (y - x < 1e-9) continue;
      if (high) out.push({ beat: beat + ((y - x) * (high.beat - low.beat)) / (high.place - low.place), taken: taken + y - x, clock: false, marker: i - 1 });
      else out.push({ beat: own ? beat + ((y - x) * own) / 60 : pace.beats(pace.seconds(beat) + (y - x) * stretch), taken: taken + y - x, clock: !own });
    }
  };
  if (!loop) run(0, size);
  else {
    const [a, b] = reverse ? [place(loop.to), place(loop.from)] : [place(loop.from), place(loop.to)];
    run(0, b);
    for (let n = 1; n < loop.count && !full(); n++) run(a, b);
    run(b, size);
  }
  return out;
}
/** The first step at or after a value, or the last one. */
function after(steps: readonly Step[], key: "beat" | "taken", v: number): number {
  let low = 0, high = steps.length - 1;
  while (high - low > 1) { const mid = (low + high) >> 1; if (steps[mid][key] < v) low = mid; else high = mid; }
  return high;
}
/** Seconds of sound that a clip used after some beats. */
export function takenAt(steps: readonly Step[], pace: Pace, beats: number): number {
  const i = after(steps, "beat", beats), a = steps[i - 1], b = steps[i];
  if (!a) return 0;
  const [x, low, high] = b.clock ? [beats, a.beat, b.beat].map(pace.seconds) : [beats, a.beat, b.beat];
  return a.taken + ((x - low) * (b.taken - a.taken)) / (high - low);
}
/** Beats after which a clip used some seconds of sound. */
export function heardAt(steps: readonly Step[], pace: Pace, taken: number): number {
  const i = after(steps, "taken", taken), a = steps[i - 1], b = steps[i];
  if (!a) return 0;
  const part = (taken - a.taken) / (b.taken - a.taken), low = b.clock ? pace.seconds(a.beat) : a.beat, high = b.clock ? pace.seconds(b.beat) : b.beat, x = low + part * (high - low);
  return b.clock ? pace.beats(x) : x;
}
