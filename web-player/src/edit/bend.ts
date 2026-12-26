// Pitch that is drawn over the notes (spec §63.2). A curve belongs to one note and counts semitones from it.
import { between } from "../../../engine/compiler/automation.ts";
import type { NoteCurve } from "../../../engine/compiler/events.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { textOf } from "./text.ts";

/** `at` goes from 0 to 1 over the note. */
export interface Point { at: number; value: number }
/** What a pen has drawn: beats and pitches, in time. */
export type Line = readonly { x: number; y: number }[];

/** Places of a curve in one note, and the most points that one note takes. */
const GRID = 960, MOST = 64, FINE = 0.03;

export function valueAt(curve: NoteCurve | undefined, at: number): number {
  const n = curve ? curve.findLastIndex((k) => k.at <= at + 1e-9) : -1;
  if (n < 0) return 0;
  const k = curve![n], next = curve![n + 1];
  return !next || k.ease === "step" ? k.value : between(k.value, next.value, (at - k.at) / (next.at - k.at), k.ease);
}
/** A curve as straight lines. A step takes the smallest time there is. */
export function pointsOf(curve: NoteCurve | undefined): Point[] {
  if (!curve?.length) return [{ at: 0, value: 0 }, { at: 1, value: 0 }];
  const out: Point[] = [], add = (at: number, value: number) => { if (!out.length || at > out.at(-1)!.at) out.push({ at, value }); };
  if (curve[0].at > 0) { add(0, 0); add(curve[0].at - 1 / GRID, 0); }
  curve.forEach((k, i) => {
    const next = curve[i + 1], end = next?.at ?? 1;
    add(k.at, k.value);
    if (!next || k.ease === "step") { if (next && next.value !== k.value) add(end - 1 / GRID, k.value); else if (!next) add(1, k.value); return; }
    if (k.ease !== "linear") for (let n = 1; n < 16; n++) add(k.at + ((end - k.at) * n) / 16, between(k.value, next.value, n / 16, k.ease));
  });
  return out;
}
const read = (points: readonly Point[], at: number) => {
  const n = points.findLastIndex((p) => p.at <= at), a = points[Math.max(0, n)], b = points[n + 1];
  return n < 0 || !b || b.at === a.at ? a.value : a.value + ((b.value - a.value) * (at - a.at)) / (b.at - a.at);
};
/** Puts a drawn part into a curve. What lies outside of it stays. */
export function redraw(old: readonly Point[], part: readonly Point[]): Point[] {
  if (!part.length) return [...old];
  const from = Math.max(0, part[0].at), to = Math.min(1, part.at(-1)!.at), edge = 1 / GRID, out: Point[] = [];
  if (from > edge) out.push(...old.filter((p) => p.at < from - edge), { at: from - edge, value: read(old, from - edge) });
  out.push(...part);
  if (to < 1 - edge) out.push({ at: to + edge, value: read(old, to + edge) }, ...old.filter((p) => p.at > to + edge));
  // A line that ends right at the edge of the note goes on to it.
  if (out[0].at > 0) out[0] = { ...out[0], at: 0 };
  if (out.at(-1)!.at < 1) out[out.length - 1] = { ...out.at(-1)!, at: 1 };
  return out;
}
/** Few points that sound the same: the one that is furthest off comes back until all are near enough. */
export function thin(points: readonly Point[]): Point[] {
  const all = new Map<number, number>();
  for (const p of points) all.set(Math.round(Math.max(0, Math.min(1, p.at)) * GRID), Math.round(p.value * 100) / 100);
  const list = [...all].sort((a, b) => a[0] - b[0]), kept = new Set([0, list.length - 1]);
  const worst = (a: number, b: number) => { let at = -1, off = FINE; for (let i = a + 1; i < b; i++) { const u = (list[i][0] - list[a][0]) / (list[b][0] - list[a][0]), d = Math.abs(list[i][1] - list[a][1] - (list[b][1] - list[a][1]) * u); if (d > off) { at = i; off = d; } } return { a, b, at, off }; };
  const spans = [worst(0, list.length - 1)];
  while (kept.size < MOST) {
    const n = spans.reduce((best, s, i) => (s.at >= 0 && (best < 0 || s.off > spans[best].off) ? i : best), -1);
    if (n < 0) break;
    const { a, b, at } = spans[n];
    kept.add(at);
    spans.splice(n, 1, worst(a, at), worst(at, b));
  }
  return [...kept].sort((a, b) => a - b).map((i) => ({ at: list[i][0] / GRID, value: list[i][1] }));
}
/** How a curve is written, or null when it does nothing. */
export function curveText(points: readonly Point[]): string | null {
  const few = thin(points);
  if (few.every((p) => p.value === 0)) return null;
  const parts = few.slice(1).map((p, i) => ({ a: few[i].value, b: p.value, size: Math.round((p.at - few[i].at) * GRID) })), gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a), by = parts.reduce((n, p) => gcd(n, p.size), 0) || 1;
  return `curve { ${parts.map(({ a, b, size }) => `${a}st${a === b ? "" : ` -> ${b}st`}${size === by ? "" : `:${size / by}`}`).join(" ")} }`;
}
/** Two halves of a curve that is cut at a place. */
export function cutCurve(curve: NoteCurve | undefined, at: number): [string | null, string | null] {
  const points = pointsOf(curve), middle = { at, value: read(points, at) };
  return [curveText([...points.filter((p) => p.at < at), middle].map((p) => ({ at: p.at / at, value: p.value }))), curveText([middle, ...points.filter((p) => p.at > at)].map((p) => ({ at: (p.at - at) / (1 - at), value: p.value })))];
}

/** Goes on with a line. Where the pen has been before, the new way counts. */
export function drawOn(line: Line, x: number, y: number): Line {
  if (!line.length) return [{ x, y }];
  // The pen is where the last call left it, which is marked by its place at the end of the list.
  const last = pens.get(line) ?? line.at(-1)!, low = Math.min(last.x, x), high = Math.max(last.x, x), out = [...line.filter((p) => p.x < low || (p.x === last.x && p.x !== x && p.x === low)), ...(x < last.x ? [{ x, y }, last] : x > last.x ? [last, { x, y }] : [{ x, y }]), ...line.filter((p) => p.x > high)];
  const clean = out.filter((p, i) => !i || p.x > out[i - 1].x);
  pens.set(clean, { x, y });
  return clean;
}
const pens = new WeakMap<Line, { x: number; y: number }>();

export interface Under { /** Beats. */ at: number; length: number; pitch: number }
/** The part of a line over one note, as a part of its curve. */
export function partOver(line: Line, { at, length, pitch }: Under): Point[] {
  if (!line.length || line.at(-1)!.x <= at || line[0].x >= at + length) return [];
  const flat = line.map((p) => ({ at: (p.x - at) / length, value: p.y - pitch })), inside = flat.filter((p) => p.at > 0 && p.at < 1);
  return [...(flat[0].at <= 0 ? [{ at: 0, value: read(flat, 0) }] : []), ...inside, ...(flat.at(-1)!.at >= 1 ? [{ at: 1, value: read(flat, 1) }] : [])];
}
/** Between two places the note has its own pitch again. */
export const flatOver = (from: number, to: number, { at, length }: Under): Point[] => { const a = Math.max(0, (from - at) / length), b = Math.min(1, (to - at) / length); return b > a ? [{ at: a, value: 0 }, { at: b, value: 0 }] : []; };

/** The text `{ … }` after a note with one attribute changed, or without it. The others stay as they are written. */
export function withAttribute(text: string, name: string, value: string | null): string {
  if (!text) return value === null ? "" : `{ ${name}: ${value} }`;
  const start = "let x = { @4 c4", source = `${start}${text} | }`, let_ = parse(source).file.items[0], pattern = let_?.kind === "let" && let_.value.kind === "piped" && let_.value.of.kind === "pattern" ? let_.value.of : undefined, bar = pattern?.items.find((i) => i.kind === "bar"), note = bar?.items.find((i) => i.kind === "note"), all = note?.attributes;
  if (!all) return text;
  const at = (n: number) => n - start.length, old = all.items.find((i) => i.kind === "setting" && i.name.text === name);
  if (old) {
    if (value !== null) return `${text.slice(0, at(old.from))}${name}: ${value}${text.slice(at(old.to))}`;
    if (all.items.length === 1) return "";
    const n = all.items.indexOf(old), next = all.items[n + 1];
    return next ? text.slice(0, at(old.from)) + text.slice(at(next.from)) : text.slice(0, at(all.items[n - 1].to)) + text.slice(at(old.to));
  }
  if (value === null) return text;
  const last = all.items.at(-1);
  return last ? `${text.slice(0, at(last.to))} ${name}: ${value}${text.slice(at(last.to))}` : `{ ${name}: ${value} }`;
}
/** What an attribute says, or undefined. */
export const attributeOf = (text: string, name: string): string | undefined => {
  let found: string | undefined;
  if (!text) return;
  const source = `let x = { @4 c4${text} | }`, let_ = parse(source).file.items[0];
  if (let_?.kind === "let" && let_.value.kind === "piped" && let_.value.of.kind === "pattern") for (const b of let_.value.of.items) if (b.kind === "bar") for (const n of b.items) if (n.kind === "note") for (const i of n.attributes?.items ?? []) if (i.kind === "setting" && i.name.text === name) found = textOf(source, i.value);
  return found;
};
