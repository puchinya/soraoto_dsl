// The notes of a compiled song with their places in bars, chords and keys, for all that reads them.
import { parseChord } from "../../../../engine/compiler/chords.ts";
import type { Performance, Song } from "../../../../engine/compiler/song.ts";
import { meterAt } from "../timing.ts";
import { type Bar, type Range, barsOf, noteName } from "./places.ts";

/** Where a source is: `12`, or `riffs.soraoto:3`. */
export type LineOf = (event: Pick<Performance, "sources">) => number | string | undefined;
/** One sounding note with its beats from the first sound. */
export interface Note { track: string; at: number; to: number; pitch?: number; drum?: string; event: Performance; bar: Bar }

export const round = (x: number, digits = 2) => +x.toFixed(digits), TINY = 1e-6;
export const wrap = (n: number) => ((n % 12) + 12) % 12;
export function notesOf(song: Song, range: Range, tracks?: readonly string[]): Note[] {
  const bars = barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to), out: Note[] = [];
  if (!bars.length) return out;
  const from = bars[0].from, to = bars.at(-1)!.to;
  for (const track of song.tracks) {
    if (tracks && !tracks.includes(track.name)) continue;
    let k = 0;
    for (const event of track.events) {
      const at = event.start.value - song.start.value;
      if (at < from - TINY || at >= to - TINY) continue;
      while (k + 1 < bars.length && at >= bars[k + 1].from - TINY) k++;
      while (k > 0 && at < bars[k].from - TINY) k--;
      out.push({ track: track.name, at, to: at + event.duration.value, pitch: event.pitch, drum: event.drum, event, bar: bars[k] });
    }
  }
  return out;
}
export const place = (n: Note) => ({ bar: n.bar.bar, beat: round(n.at - n.bar.from + 1) });
export const keyAt = (song: Song, beat: number) => song.keys.findLast((k) => k.at.value - song.start.value <= beat + TINY)?.key;
export const chordAt = (song: Song, beat: number) => song.chords.findLast((c) => c.at.value - song.start.value <= beat + TINY && c.at.value - song.start.value + c.duration.value > beat + TINY);
export const KEYS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** The root and the pitch classes of a chord. The symbol of a transposed one names its root and what was written: `D (C +2)`. */
export function tonesOf(symbol: string, key: ReturnType<typeof keyAt>): { root: number; mask: number } | null {
  const moved = /^\S+ \((.*) ([+-]\d+)\)$/.exec(symbol), by = moved ? Number(moved[2]) : 0, chord = parseChord(moved ? moved[1] : symbol, moved && key ? { ...key, tonic: wrap(key.tonic - by) } : key);
  if (!chord || typeof chord === "string") return null;
  let mask = 1 << wrap(chord.bass + by);
  for (let i = 0; i < 12; i++) if (chord.mask >> i & 1) mask |= 1 << wrap(i + by);
  return { root: wrap(chord.root + by), mask };
}
/** On a beat of the bar that the meter stresses. */
export const strong = (song: Song, n: Note) => { const m = meterAt(song, n.at), one = 4 / m.denominator, beat = (n.at - n.bar.from) / one; return Math.abs(beat - Math.round(beat)) < 0.02 && (m.numerator % 3 === 0 && m.numerator > 3 ? Math.round(beat) % 3 === 0 : m.numerator === 4 ? Math.round(beat) % 2 === 0 : Math.round(beat) === 0); };

/** The chord where a note begins or goes on, with its tones. Null where none is written, or none is known. */
export function chordsOf(song: Song) {
  const known = new Map<string, ReturnType<typeof tonesOf>>();
  return (beat: number) => {
    const c = chordAt(song, beat);
    if (!c) return null;
    const key = keyAt(song, beat), id = `${c.symbol} ${key?.tonic} ${key?.mask}`;
    if (!known.has(id)) known.set(id, tonesOf(c.symbol, key));
    const tones = known.get(id)!;
    return tones && { symbol: c.symbol, ...tones };
  };
}

export const spread = (pitches: number[]) => (pitches.length ? `${noteName(Math.min(...pitches))}..${noteName(Math.max(...pitches))}` : "");
/** The highest line, and whether other notes sounded with it. */
export function highestOf(list: Note[]) {
  const sorted = list.filter((n) => n.pitch !== undefined).sort((a, b) => a.at - b.at || b.pitch! - a.pitch!), line: Note[] = [];
  let chords = false;
  for (const n of sorted) {
    const last = line.at(-1);
    if (last && n.at < last.at + TINY) { chords = true; continue; }
    if (last && n.at < last.to - 0.1 && n.pitch! < last.pitch!) { chords = true; continue; }
    line.push(n);
  }
  return { line, chords };
}
