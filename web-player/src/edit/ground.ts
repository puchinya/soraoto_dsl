// The bars that an editor of audio shows: those of one section, or of the whole song in the order that it plays (spec §41.1).
import { barsAt, positionInSong, positionOf } from "../../../engine/compiler/audio.ts";
import { type Ratio, ZERO, ratio } from "../../../engine/compiler/ratio.ts";
import type { Song } from "../../../engine/compiler/song.ts";
import { lengthText, placeText } from "./audio.ts";

/** A bar. Places are quarter notes from the start of the ground. */
export interface Bar { at: Ratio; size: Ratio; /** Quarter notes of a beat. */ beat: Ratio; /** As `bar.beat` counts it. */ n: number; /** The section that begins here. */ name?: string }
export interface Ground {
  /** One after the other, also some after the end when something is there. */
  bars: readonly Bar[];
  /** What is placed here begins before this. */
  end: Ratio;
  /** Where all of this is in the song, or null for a section that never plays. */
  origin: { /** Beats from the first sound. */ from: number; start: Ratio; end: Ratio } | null;
  /** A place as it is written. */
  text(at: Ratio): string;
  /** The place of a text, or undefined when there is none. */
  place(text: string): Ratio | undefined;
}

export function sectionGround(count: number, bar: Ratio, beat: Ratio, origin: Ground["origin"]): Ground {
  return { bars: Array.from({ length: count }, (_, i) => ({ at: bar.times(ratio(i)), size: bar, beat, n: i + 1 })), end: bar.times(ratio(count)), origin, text: (at) => placeText(at, bar, beat), place: (text) => positionOf(text, bar, beat, count) };
}
/** `reach` are the beats that have to be in view, also after the end. */
export function songGround(song: Pick<Song, "sections" | "meters" | "start" | "end">, reach = 0): Ground {
  const bars: Bar[] = [], end = song.end.minus(song.start);
  song.sections.forEach((s, i) => {
    const { bar, beat } = barsAt(song, s.start), at = s.start.minus(song.start);
    // The notes before the first bar are in a bar of their own that nobody counts.
    if (!i) for (let k = Math.ceil(at.value / bar.value - 1e-9); k > 0; k--) bars.push({ at: at.minus(bar.times(ratio(k))), size: bar, beat, n: 1 - k });
    for (let k = 0; k < s.bars; k++) bars.push({ at: at.plus(bar.times(ratio(k))), size: bar, beat, n: s.startBar + k, ...(!k && { name: s.name }) });
  });
  for (let last = bars.at(-1); last && last.at.value + last.size.value < reach; last = bars.at(-1)) bars.push({ at: last.at.plus(last.size), size: last.size, beat: last.beat, n: last.n + 1 });
  const text = (at: Ratio) => {
    const b = bars[barAt(bars, at.value)], first = bars.find((x) => x.n === 1);
    if (!b) return placeText(at, ratio(4), ratio(1));
    if (first && at.compare(first.at) < 0) return `1.1-${lengthText(first.at.minus(at))}`;
    return placeText(at.minus(b.at).plus(b.size.times(ratio(b.n - 1))), b.size, b.beat);
  };
  return { bars, end, origin: { from: 0, start: song.start, end: song.end }, text, place: (at) => positionInSong(at, song)?.minus(song.start) };
}

/** The number of the bar where a beat is. What lies outside belongs to the first or the last one. */
export function barAt(bars: readonly Bar[], beat: number): number {
  let low = 0, high = bars.length - 1;
  while (low < high) { const mid = Math.ceil((low + high) / 2); if (bars[mid].at.value <= beat + 1e-6) low = mid; else high = mid - 1; }
  return low;
}
/** Beats up to the end of the last bar. */
export const widthOf = ({ bars }: Pick<Ground, "bars">) => { const last = bars.at(-1); return last ? last.at.value + last.size.value : 0; };
/** What the editors snap to: the lines of the bars, or steps that begin again in each bar. */
export type Grid = "bar" | "beat" | Ratio;
const stepOf = (b: Bar, grid: Grid) => (grid === "bar" ? b.size : grid === "beat" ? b.beat : grid);
/** The line next to a beat, or the one before or after it. The last bar goes on. */
export function snapped({ bars }: Pick<Ground, "bars">, beat: number, grid: Grid, way: "next" | "before" | "after" = "next"): Ratio {
  const b = bars[barAt(bars, beat)];
  if (!b) return ZERO;
  const step = stepOf(b, grid), low = b.at.plus(step.times(ratio(Math.max(0, Math.floor((beat - b.at.value) / step.value + 1e-6))))), end = b.at.plus(b.size), over = low.plus(step), high = b !== bars.at(-1) && over.compare(end) > 0 ? end : over;
  const next = way === "before" ? low : way === "after" ? (beat - low.value < 1e-6 ? low : high) : beat - low.value < high.value - beat ? low : high;
  return next.n < 0 ? ZERO : next;
}
/** The lines between two beats, none closer than `least` beats. */
export function* linesIn({ bars }: Pick<Ground, "bars">, from: number, to: number, grid: Grid, least: number): Generator<{ at: number; kind: "bar" | "beat" | "grid"; bar: Bar }> {
  for (let i = barAt(bars, from); i < bars.length && bars[i].at.value < to; i++) {
    const bar = bars[i], step = Math.max(least, stepOf(bar, grid).value), start = bar.at.value;
    for (let k = 0; k * step < bar.size.value - 1e-6; k++) { const at = start + k * step, beats = (k * step) / bar.beat.value; if (at >= -1e-6 && at < to) yield { at, bar, kind: !k ? "bar" : Math.abs(beats - Math.round(beats)) < 1e-6 ? "beat" : "grid" }; }
  }
}
