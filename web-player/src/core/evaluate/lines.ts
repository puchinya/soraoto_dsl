// Lines of texts: where a note is written, and which lines differ.
import { SONG, moduleOf } from "../song.ts";
import type { LineOf } from "./score.ts";

const startsOf = (text: string) => { const out = [0]; for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) out.push(i + 1); return out; };
/** `modules`: names and texts of the shared modules. The place in the song counts first, as only that can be edited there. */
export function lineOf(source: string, modules: readonly (readonly [string, string])[]): LineOf {
  const starts = new Map([[SONG, startsOf(source)]]), texts = new Map(modules);
  return ({ sources }) => {
    const at = sources.find((s) => s.file === SONG) ?? sources[0];
    if (!at) return undefined;
    const name = moduleOf(at.file);
    let list = starts.get(at.file);
    if (!list) starts.set(at.file, list = startsOf(texts.get(name ?? "") ?? ""));
    let a = 0, b = list.length;
    while (b - a > 1) { const m = (a + b) >> 1; if (list[m] <= at.from) a = m; else b = m; }
    return name === undefined ? a + 1 : `${name}:${a + 1}`;
  };
}

export interface LineChange { line: number; was?: string; now?: string }
/** Lines above this are compared as one block, since each pair of them would be looked at. */
const MOST = 4_000_000;
/** The lines that differ. `line` counts in the new text. */
export function differentLines(before: string, after: string): LineChange[] {
  const a = before.split("\n"), b = after.split("\n"), out: LineChange[] = [];
  let from = 0, x = a.length, y = b.length;
  while (from < x && from < y && a[from] === b[from]) from++;
  while (x > from && y > from && a[x - 1] === b[y - 1]) { x--; y--; }
  const n = x - from, m = y - from, wide = m + 1, small = n * m <= MOST, same = new Uint16Array(small ? (n + 1) * wide : 0);
  if (small) for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) same[i * wide + j] = a[from + i] === b[from + j] ? same[(i + 1) * wide + j + 1] + 1 : Math.max(same[(i + 1) * wide + j], same[i * wide + j + 1]);
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[from + i] === b[from + j]) { i++; j++; continue; }
    // What went and what came at one place belong together.
    const gone: string[] = [], came: string[] = [], line = from + j + 1;
    while ((i < n || j < m) && !(i < n && j < m && a[from + i] === b[from + j])) { if (j >= m || (i < n && (!small || same[(i + 1) * wide + j] >= same[i * wide + j + 1]))) gone.push(a[from + i++]); else came.push(b[from + j++]); }
    for (let k = 0; k < Math.max(gone.length, came.length); k++) out.push({ line: line + Math.min(k, Math.max(0, came.length - 1)), ...(gone[k] !== undefined && { was: gone[k].trim() }), ...(came[k] !== undefined && { now: came[k].trim() }) });
  }
  return out;
}
