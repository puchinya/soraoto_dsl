// Values that change over a section (spec §47), and the types of parameters.
import type * as A from "./ast.ts";
import type { CatalogParameter } from "./catalog.ts";
import { evaluate } from "./convert.ts";
import type { Ease } from "./events.ts";
import { EASES } from "./functions.ts";
import { unitOf } from "./notes.ts";
import { multiple, ONE, type Ratio, ratio, ZERO } from "./ratio.ts";
import type { Level, Segment } from "./song.ts";
import { attempt, type Context, describe, fail, plain, type Scope, type Value } from "./values.ts";

/** Part of a curve in beats from its start. Without a value it is the one of the track. */
export interface Piece<T> { from: Ratio; to: Ratio; a?: T; b?: T; ease: Ease }

const host = (path: string, unit: string, min: number, max: number, more: Partial<CatalogParameter> = {}): CatalogParameter => ({ path, type: "float", min, max, unit, default: 0, automation: "sample_accurate", ...more });
/** What every channel has. */
export const HOST: Record<string, CatalogParameter> = {
  gain: host("gain", "db", -Infinity, Infinity), mute: host("mute", "none", 0, 1, { type: "bool", default: false }), pan: host("pan", "pan", -1, 1), balance: host("balance", "pan", -1, 1), width: host("width", "width", 0, 2, { default: 1 }),
};
const WANTS: Record<string, string> = { db: "decibels like -6db", hz: "a frequency like 2khz", seconds: "a time like 10ms", semitone: "semitones like 2st", cent: "cents like 10cent" };

/** A value in the unit of the parameter. */
export function level(v: Value, p: CatalogParameter, scope: Scope, at: A.Span, inBeats = false): Level {
  const no = (need: string): never => fail(scope, at, "type", `${p.path} needs ${need}, not ${describe(v)}`);
  if (p.type === "bool") return v.t === "bool" ? v.v : no("true or false");
  if (p.type === "enum") {
    const name = v.t === "name" ? v.v : v.t === "int" ? String(v.v) : undefined;
    return name !== undefined && p.values!.includes(name) ? name : fail(scope, at, "unknown", `${p.path} is one of ${p.values!.join(", ")}`);
  }
  if (inBeats && v.t === "beats") return v.v.n >= 0 ? { beats: v.v } : no("a length");
  const units: Record<string, [string, number]> = { db: ["db", 1], hz: ["hz", 1], seconds: ["s", 1], semitone: ["st", 1], cent: ["st", 100] }, [unit, scale] = units[p.unit] ?? [];
  const n = unit ? (v.t === "unit" && v.unit === unit ? v.v * scale! : no(WANTS[p.unit])) : plain(v) ?? no("a number without a unit");
  if (p.type === "int" && !Number.isInteger(n)) return no("a whole number");
  if (n < p.min || n > p.max) return fail(scope, at, "range", `${p.path} is from ${p.min} to ${p.max}${{ db: "db", hz: "hz", seconds: "s" }[p.unit] ?? ""}`);
  return n;
}

/** Between whole things there is nothing to pass. */
export const smooth = (p: CatalogParameter) => p.type === "float";

/** Reads `target: value` or `target { … }`. `read` gives one value. */
export function pieces<T>(value: A.Expr | A.Curve, scope: Scope, bars: number, bar: Ratio, context: Context, ramps: boolean, read: (v: Value, scope: Scope, at: A.Span) => T): Piece<T>[] {
  const total = bar.times(ratio(bars));
  if (value.kind !== "curve") {
    const v = evaluate(value, scope, context);
    if (v.t !== "content") return [{ from: ZERO, to: total, a: read(v, scope, value), ease: "step" }];
    if (v.v.sort !== "curve") return fail(scope, value, "type", `This needs a value or a curve, not ${describe(v)}`);
    return pieces(v.v.node as A.Curve, v.v.scope, bars, bar, context, ramps, read);
  }
  const out: Piece<T>[] = [], word = (e: A.Expr) => read(evaluate(e, scope, context), scope, e);
  /** Values between two times. Without `unit` they share it by their numbers. */
  const run = (items: A.CurveItem[], from: Ratio, end: Ratio) => {
    const barless = !value.items.some((i) => i.kind !== "tail"), units = items.filter((i) => i.kind === "unit"), values = items.filter((i) => i.kind !== "unit"), counted = !barless && (units.length > 0 || values.some((i) => i.duration));
    if (barless && units.length) return fail(scope, units[0], "place", "A curve without | shares the section by :N and takes no @");
    const parts = values.map((i) => (i.duration ? amount(i.duration, scope) : ONE)), sum = parts.reduce((a, b) => a.plus(b), ZERO), made: Piece<T>[] = [];
    let at = from, unit = ONE, n = 0;
    for (const item of items) {
      if (item.kind === "unit") { unit = unitOf(item.text, scope, item); continue; }
      const part = parts[n++], to = counted ? at.plus(unit.times(part)) : at.plus(end.minus(from).times(part.over(sum)));
      if (to.compare(end) > 0) return fail(scope, item, "long", "This goes past the end of the bar");
      if (item.kind === "point") {
        const a = word(item.level), b = item.goal && word(item.goal);
        if (item.goal && !ramps) return fail(scope, item, "type", "This has no values in between, so it cannot use ->");
        if (item.ease && !item.goal) return fail(scope, item.ease, "place", `${item.ease.text} needs ->`);
        made.push({ from: at, to, a, ...(b !== undefined && { b }), ease: item.goal ? (item.ease?.text as Ease) ?? "linear" : "step" });
      } else {
        // `~` holds the last value. At the start of the section it is the one of the track.
        const last = made.at(-1) ?? out.at(-1), a = last && (last.ease === "step" ? last.a : last.b ?? last.a);
        made.push({ from: at, to, ...(a !== undefined && { a }), ease: "step" });
      }
      at = to;
    }
    out.push(...made);
    if (counted && at.compare(end) < 0) scope.module.report.add("short", "This bar is short. The last value holds", items[0].from, items.at(-1)!.to, "warning");
  };
  const flat: (A.Bar<A.CurveItem> | undefined)[] = [], lay = (items: A.Curve["items"]) => {
    for (const i of items) {
      if (flat.length > bars) return;
      if (i.kind === "repeat") for (let n = 0; n < i.times && flat.length <= bars; n++) lay(i.bars);
      else if (i.kind === "bar" && i.again) {
        if (!flat.length) scope.module.report.add("bars", "% repeats the bar before it, and there is none", i.from, i.to);
        for (let n = 0; n < i.again && flat.length <= bars; n++) flat.push(flat.at(-1));
      } else if (i.kind === "bar") flat.push(i.bad ? undefined : i);
      else if (value.items.some((x) => x.kind !== "tail")) flat.push({ ...i, kind: "bar" });
      else attempt(scope, i, () => run(i.items, ZERO, total), undefined);
    }
  };
  lay(value.items);
  if (flat.length > bars) { const extra = flat[bars] ?? value; scope.module.report.add("long", `The section has ${bars} ${bars === 1 ? "bar" : "bars"}, and this is bar ${bars + 1}`, extra.from, extra.to); flat.length = bars; }
  flat.forEach((b, n) => { if (b) attempt(scope, b, () => run(b.items, bar.times(ratio(n)), bar.times(ratio(n + 1))), undefined); });
  const last = out.at(-1), a = last && (last.ease === "step" ? last.a : last.b ?? last.a);
  if (last && last.to.compare(total) < 0) out.push({ from: last.to, to: total, ...(a !== undefined && { a }), ease: "step" });
  return out;
}
const amount = (d: A.Word, scope: Scope) => { try { return multiple(d.text.slice(1)); } catch { return fail(scope, d, "range", "A length is more than 0"); } };

/** The value of a curve at a time. */
export function valueAt<T>(list: Piece<T>[], at: Ratio): T | undefined {
  const p = list.find((p) => p.from.compare(at) <= 0 && p.to.compare(at) > 0);
  if (!p || p.b === undefined || p.a === undefined) return p?.a;
  return between(p.a as number, p.b as number, at.minus(p.from).over(p.to.minus(p.from)).value, p.ease) as T;
}
export const between = (a: number, b: number, u: number, ease: Ease) => a + (b - a) * EASES[ease](u);

/** Pieces at their place in the song. Where a piece has no value, `rest` is the value of the track. */
export const placed = <T>(list: Piece<T>[], start: Ratio, rest: T): Segment<T>[] => list.map((p) => { const a = p.a ?? rest; return { from: start.plus(p.from), to: start.plus(p.to), a, b: p.b ?? a, ease: p.b === undefined ? "step" : p.ease }; });

/** Number of written bars. */
export function curveBars(c: A.Expr | A.Curve): number {
  if (c.kind !== "curve") return 0;
  const count = (items: A.Curve["items"]): number => items.reduce((n, i) => n + (i.kind === "repeat" ? i.times * count(i.bars) : i.kind === "bar" ? i.again ?? 1 : 0), 0), bars = count(c.items);
  return bars && c.items.at(-1)!.kind === "tail" ? bars + 1 : bars;
}
