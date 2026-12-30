// Points of an automation curve over a section, for a lane that shows and moves them.
import type * as A from "../../../engine/compiler/ast.ts";
import { LEVELS } from "../../../engine/compiler/notes.ts";
import { ONE, type Ratio, ZERO, multiple, noteLength, ratio } from "../../../engine/compiler/ratio.ts";
import { setPoint } from "./structure.ts";
import { type Change, append, refuse, replace, textOf } from "./text.ts";
import { type Automation, type Song, chain, sectionOf } from "./tree.ts";

/** `ease` is the way to the next point. Two points at one time are a jump. */
export interface Dot { at: Ratio; value: number; text: string; ease: string }
/** Part of the written curve. `point` is there when nothing else has the same text. */
interface Piece { from: Ratio; to: Ratio; a: string; b: string; ease: string; /** The first of its two points. */ dot: number; point?: A.Point }
export interface Line { node?: Automation; /** It stands in this section, not in the one it is based on. */ own: boolean; pieces: Piece[]; dots: Dot[] }

const SCALES: Record<string, number> = { ms: 1000, khz: 0.001 }, WRITTEN: Record<string, string[]> = { hz: ["hz", "khz"], db: ["db"], seconds: ["s", "ms"], cent: ["cent"], semitone: ["st"] };
/** The number that a text stands for in the unit of its parameter, or NaN for a variable or a formula. */
export function numberOf(text: string, unit?: string): number {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i.exec(text);
  return m && (unit === undefined || (WRITTEN[unit] ?? [""]).includes(m[2])) ? Number(m[1]) / (SCALES[m[2]] ?? 1) : NaN;
}

const find = (file: Song, section: string, target: string) => chain(file, section).flatMap((s) => s.items).find((i): i is Automation => i.kind === "automation" && i.target.text === target);

/** The pieces of a curve in quarter notes, or null for one that only its text can show. */
function piecesOf(source: string, value: Automation["value"], bars: number, bar: Ratio): Omit<Piece, "dot">[] | null {
  const total = bar.times(ratio(bars)), out: Omit<Piece, "dot">[] = [];
  if (value.kind !== "curve") { const a = textOf(source, value); return [{ from: ZERO, to: total, a, b: a, ease: "linear" }]; }
  const barless = value.items.every((i) => i.kind === "tail"), flat: A.CurveItem[][] = [];
  const lay = (items: A.Curve["items"]): boolean => items.every((i) => {
    if (flat.length > bars) return false;
    if (i.kind === "repeat") { for (let n = 0; n < i.times; n++) if (!lay(i.bars)) return false; return true; }
    if (i.kind === "bar" && i.again) { for (let n = 0; n < i.again && flat.length <= bars; n++) { if (!flat.length) return false; flat.push(flat.at(-1)!); } return true; }
    if (i.kind === "bar" && i.bad) return false;
    flat.push(i.items);
    return true;
  });
  if (!lay(value.items) || flat.length > bars) return null;
  const seen = new Map<A.CurveItem, number>();
  for (const i of flat.flat()) seen.set(i, (seen.get(i) ?? 0) + 1);
  for (const [n, items] of flat.entries()) {
    const start = barless ? ZERO : bar.times(ratio(n)), end = barless ? total : start.plus(bar), values = items.filter((i) => i.kind !== "unit"), counted = !barless && (values.length < items.length || values.some((i) => i.duration));
    let at = start, unit = ONE;
    try {
      const size = (i: (typeof values)[number]) => (i.duration ? multiple(i.duration.text.slice(1)) : ONE), sum = values.reduce((s, i) => s.plus(size(i)), ZERO);
      for (const i of items) {
        if (i.kind === "unit") { const [, n, more, a, b] = /^@(\d+)([dt]?)(?:\((\d+):(\d+)\))?$/.exec(i.text)!; unit = noteLength(`1/${n}${more}`).times(a ? ratio(Number(b), Number(a)) : ONE); continue; }
        const to = at.plus(counted ? unit.times(size(i)) : end.minus(start).times(size(i).over(sum)));
        if (to.compare(end) > 0) return null;
        if (i.kind === "point") { const a = textOf(source, i.level); out.push({ from: at, to, a, b: i.goal ? textOf(source, i.goal) : a, ease: i.ease?.text ?? "linear", ...(seen.get(i) === 1 && { point: i }) }); }
        else { const last = out.at(-1); if (!last) return null; out.push({ from: at, to, a: last.b, b: last.b, ease: "linear" }); }
        at = to;
      }
    } catch { return null; }
    // What is missing holds the last value.
    if (at.compare(end) < 0) { const last = out.at(-1); if (!last) return null; out.push({ from: at, to: end, a: last.b, b: last.b, ease: "linear" }); }
  }
  const last = out.at(-1);
  if (!last) return null;
  if (last.to.compare(total) < 0) out.push({ from: last.to, to: total, a: last.b, b: last.b, ease: "linear" });
  return out;
}

function dotsOf(pieces: readonly Omit<Piece, "dot">[], read: (text: string) => number) {
  const dots: Dot[] = [];
  return { dots, pieces: pieces.map((p): Piece => {
    const last = dots.at(-1), value = read(p.a);
    if (last && last.value === value) last.ease = p.ease; else dots.push({ at: p.from, value, text: p.a, ease: p.ease });
    dots.push({ at: p.to, value: read(p.b), text: p.b, ease: "linear" });
    return { ...p, dot: dots.length - 2 };
  }) };
}

/** What a section says about `target`, or null when only the text can show it. Without a curve there are no points. */
export function lineOf(source: string, file: Song, section: string, target: string, bars: number, bar: Ratio, unit: string): Line | null {
  const node = find(file, section, target), own = !!node && sectionOf(file, section).items.includes(node);
  if (!node) return { own, pieces: [], dots: [] };
  const read = (text: string) => (target.endsWith(".dynamics") ? LEVELS[text] ?? numberOf(text, unit) : numberOf(text, unit)), pieces = piecesOf(source, node.value, bars, bar), line = pieces && dotsOf(pieces, read);
  return line?.dots.every((d) => Number.isFinite(d.value)) ? { node, own, ...line } : null;
}

const common = (a: number, b: number): number => (b ? common(b, a % b) : a);
/** Points as one curve that shares the section by `:N`. */
export function curveText(dots: readonly Dot[]): string {
  const parts = dots.slice(1).map((d, i) => ({ long: d.at.minus(dots[i].at), text: d.text === dots[i].text ? d.text : `${dots[i].text} -> ${d.text}`, ease: d.text === dots[i].text || dots[i].ease === "linear" ? "" : ` ${dots[i].ease}` })).filter((p) => p.long.n > 0);
  const whole = parts.reduce((n, p) => (n / common(n, p.long.d)) * p.long.d, 1), sizes = parts.map((p) => p.long.n * (whole / p.long.d)), by = sizes.reduce(common, 0), even = sizes.every((s) => s === sizes[0]);
  return `{ ${parts.map((p, i) => `${p.text}${even ? "" : `:${sizes[i] / by}`}${p.ease}`).join("  ")} }`;
}

/** Writes the points. When only values are new, bars and lengths stay as they were written. */
export function putLine(source: string, file: Song, section: string, target: string, line: Line, dots: readonly Dot[]): Change[] {
  const { node, own, pieces } = line;
  if (!node || !own) return dots.length < 2 ? refuse("cannot") : append(source, sectionOf(file, section), `${target} ${curveText(dots)}`);
  const kept = node.value.kind === "curve" && dots.length === line.dots.length && dots.every((d, i) => d.at.compare(line.dots[i].at) === 0) ? inPlace(pieces, line.dots, dots) : null;
  return kept ?? (node.value.kind === "curve" ? replace(node.value, curveText(dots)) : replace(node, `${target} ${curveText(dots)}`));
}
function inPlace(pieces: readonly Piece[], was: readonly Dot[], dots: readonly Dot[]): Change[] | null {
  const out: Change[] = [];
  for (const { dot, point } of pieces) {
    const a = dots[dot], b = dots[dot + 1], level = a.text !== was[dot].text, ease = a.ease !== was[dot].ease;
    if (!level && !ease && b.text === was[dot + 1].text) continue;
    if (!point) return null;
    const ramp = !!point.goal || a.text !== b.text;
    out.push(...setPoint(point, { ...(level && { level: a.text }), ...(ramp && (!point.goal || b.text !== was[dot + 1].text) && { goal: b.text }), ...(ease && ramp && { ease: a.ease === "linear" ? null : a.ease }) }));
  }
  return out;
}
