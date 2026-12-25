// A small picture of a song: a row for each track, filled where it plays.
import type { Song } from "../../../engine/compiler/song.ts";

const COLUMNS = 48;
export function shapeOf(song: Song): string[] {
  const start = song.start.value, size = Math.max(1e-6, song.end.value - start) / COLUMNS;
  return song.tracks.map((t) => {
    const row = Array<boolean>(COLUMNS).fill(false);
    for (const e of t.events) for (let i = Math.max(0, Math.floor((e.start.value - start) / size)), end = Math.min(COLUMNS - 1, Math.floor((e.start.value + e.duration.value - start - 1e-6) / size)); i <= end; i++) row[i] = true;
    let path = "";
    for (let i = 0; i < COLUMNS; i++) if (row[i]) { const from = i; while (row[i + 1]) i++; path += `M${from} 0H${i + 1}`; }
    return path;
  });
}
/** Runs one job after another, and between two of them lets the page go on. */
let last: Promise<unknown> = Promise.resolve();
export function inOrder<T>(job: () => Promise<T>): Promise<T> { const next = last.then(() => new Promise((r) => setTimeout(r))).then(job); last = next.catch(() => {}); return next; }
