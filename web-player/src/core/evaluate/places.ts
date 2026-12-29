// The bars of a song, and what a range of them is called.
import type { Song } from "../../../../engine/compiler/song.ts";
import { lengthOf, placeAt, secondsAt } from "../timing.ts";

/** `from` and `to` are beats from the first sound. A pickup is in bar 0. */
export interface Bar { bar: number; from: number; to: number; section: number }
/** Bars from `from` up to `to`, both included. */
export interface Range { from: number; to: number }

const all = new WeakMap<Song, Bar[]>();
export function barsOf(song: Song): Bar[] {
  let bars = all.get(song);
  if (!bars) {
    bars = [];
    const end = lengthOf(song), meters = song.meters.length ? song.meters.map((m) => ({ bar: m.bar, at: m.at.value - song.start.value, long: m.numerator * 4 / m.denominator })) : [{ bar: 1, at: 0, long: 4 }];
    let bar = end > 0 ? placeAt(song, 0).bar : 1;
    for (let from = 0; from < end - 1e-6; bar++) {
      const m = meters.findLast((m) => m.bar <= bar) ?? meters[0], to = Math.min(end, m.at + (bar + 1 - m.bar) * m.long);
      if (to > from + 1e-6) bars.push({ bar, from, to, section: song.sections.findIndex((s) => from + 1e-6 >= s.start.value - song.start.value && from + 1e-6 < s.end.value - song.start.value) });
      from = Math.max(from, to);
    }
    all.set(song, bars);
  }
  return bars;
}
const round = (x: number, digits = 2) => +x.toFixed(digits);
/** `Chorus`, or `Chorus 2` for the second time. */
export const sectionName = (song: Song, i: number) => { const s = song.sections[i]; return !s ? "" : song.sections.filter((x) => x.name === s.name).length > 1 ? `${s.name} ${song.sections.slice(0, i + 1).filter((x) => x.name === s.name).length}` : s.name; };

/** What an agent wrote for a place, as bars that are there. `within`: only these can be named. */
export function rangeOf(song: Song, { from_bar, to_bar, section }: { from_bar?: unknown; to_bar?: unknown; section?: unknown }, within?: Range): Range | { error: string } {
  const bars = barsOf(song), first = within?.from ?? bars[0]?.bar ?? 1, last = within?.to ?? bars.at(-1)?.bar ?? 1;
  let range = { from: first, to: last };
  if (section !== undefined && section !== "") {
    const names = song.sections.map((_, i) => sectionName(song, i)), at = names.indexOf(String(section)), i = at >= 0 ? at : song.sections.findIndex((s) => s.name === section);
    if (i < 0) return { error: `No such section plays. Sections: ${names.join(", ").slice(0, 600)}` };
    const own = bars.filter((b) => b.section === i);
    range = { from: own[0].bar, to: own.at(-1)!.bar };
  } else {
    if (from_bar !== undefined) range.from = Number(from_bar);
    if (to_bar !== undefined) range.to = Number(to_bar); else if (from_bar !== undefined && within === undefined) range.to = last;
  }
  if (!Number.isInteger(range.from) || !Number.isInteger(range.to) || range.from > range.to || range.from < first || range.to > last) return { error: `${within ? "This render has" : "The song has"} the bars ${first} to ${last}.` };
  return range;
}
/** `9-12 Chorus`. */
export const textOfRange = (song: Song, { from, to }: Range) => { const bars = barsOf(song).filter((b) => b.bar >= from && b.bar <= to), names = [...new Set(bars.map((b) => sectionName(song, b.section)).filter(Boolean))]; return { bars: from === to ? `${from}` : `${from}-${to}`, ...(names.length && { sections: names.length > 4 ? `${names.slice(0, 3).join(", ")}, … ${names.at(-1)}` : names.join(", ") }), seconds: `${round(secondsAt(song, bars[0]?.from ?? 0))}-${round(secondsAt(song, bars.at(-1)?.to ?? 0))}` }; };

const NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"];
/** `c4` for 60, as songs write it. */
export const noteName = (pitch: number) => `${NAMES[((Math.round(pitch) % 12) + 12) % 12]}${Math.floor(Math.round(pitch) / 12) - 1}`;
