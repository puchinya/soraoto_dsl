// How the tracks of a song go together, as far as the written notes tell.
import type { Song } from "../../../../engine/compiler/song.ts";
import { type Range, barsOf } from "./places.ts";
import { TINY, notesOf, spread } from "./score.ts";
import type { Row } from "./sound.ts";

/** Beats between two looks, and semitones that count as the same register. */
const LOOK = 0.25, CLOSE = 4;
interface Part { name: string; /** The lowest and the highest note at each look, or null. */ now: ([number, number] | null)[]; starts: Set<number>; sounding: number; pitches: number[] }

/** Each pair of tracks: how much they sound at once, how near their notes are, and how many of their notes begin together. */
export function arrangement(song: Song, range: Range, only?: string): Row[] {
  const bars = barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to);
  if (!bars.length) return [];
  const from = bars[0].from, looks = Math.ceil((bars.at(-1)!.to - from) / LOOK - TINY), barAt = (i: number) => bars.findLast((b) => b.from <= from + i * LOOK + TINY)!.bar;
  const parts = song.tracks.flatMap(({ name }): Part[] => {
    const list = notesOf(song, range, [name]), now: Part["now"] = Array(looks).fill(null), drums = list.every((n) => n.pitch === undefined);
    if (!list.length) return [];
    for (const n of list) for (let i = Math.max(0, Math.floor((n.at - from) / LOOK + TINY)); i < looks && from + i * LOOK < n.to - TINY; i++) { const p = n.pitch; if (p !== undefined) { const o = now[i]; now[i] = o ? [Math.min(o[0], p), Math.max(o[1], p)] : [p, p]; } }
    return [{ name, now, starts: new Set(list.map((n) => Math.round((n.at - from) * 12))), sounding: drums ? 0 : now.filter(Boolean).length, pitches: list.flatMap((n) => (n.pitch === undefined ? [] : [n.pitch])) }];
  });
  const rows: { row: Row; n: number }[] = [], percent = (n: number, of: number) => Math.round(100 * n / Math.max(1, of));
  for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) {
    if (only && a.name !== only && b.name !== only) continue;
    let together = 0, close = 0, above = 0;
    const crowded = new Map<number, number>();
    for (let k = 0; k < looks; k++) {
      const x = a.now[k], y = b.now[k];
      if (!x || !y) continue;
      together++;
      if (x[0] <= y[1] + CLOSE && y[0] <= x[1] + CLOSE) { close++; const bar = barAt(k); crowded.set(bar, (crowded.get(bar) ?? 0) + 1); }
      if (x[1] > y[1]) above++;
    }
    const same = [...a.starts].filter((s) => b.starts.has(s)).length, fewer = Math.min(a.starts.size, b.starts.size), notes = a.sounding > 0 && b.sounding > 0;
    if (!notes && !same) continue;
    // Which one lies higher is only worth a word when it changes.
    const share = percent(above, together), most = [...crowded].sort((p, q) => q[1] - p[1] || p[0] - q[0]).slice(0, 3).map(([bar]) => bar).sort((p, q) => p - q);
    rows.push({
      n: together ? close / looks : -1 + same / Math.max(1, fewer) / 10,
      row: { tracks: `${a.name} + ${b.name}`, ...(notes && { together_percent: percent(together, Math.min(a.sounding, b.sounding)), ...(together > 0 && { same_register_percent: percent(close, together), ...(share > 5 && share < 95 && { first_is_higher_percent: share }), ...(most.length > 0 && { closest_in_bars: most.join(", ") }) }), ranges: `${spread(a.pitches)} / ${spread(b.pitches)}` }), begin_together_percent: percent(same, fewer) },
    });
  }
  return rows.sort((p, q) => q.n - p.n).map((r) => r.row);
}
