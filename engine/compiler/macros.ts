// What `|>` does: operators on streams, macros of the song and the standard ones (spec §19).
import type * as A from "./ast.ts";
import { hint } from "./diagnostics.ts";
import { inOrder, type Item, type Step, type ValueItem } from "./events.ts";
import { EventId } from "./ids.ts";
import { STANDARD, standard } from "./library.ts";
import { ratio } from "./ratio.ts";
import { bind, block, conform, type Context, describe, evaluate, fail, inBeats, itemValue, plain, type Scope, type Value } from "./values.ts";

/** Most items that one macro may make, and all of them together. */
const MOST = 1_000_000, ALL = 10_000_000;
/** Parameters of the operators, after the stream. The ones with a block also name its variables. */
export const OPERATORS: Record<string, { args: string[]; block?: number }> = {
  map: { args: [], block: 2 }, filter: { args: [], block: 2 }, flat_map: { args: [], block: 2 }, enumerate: { args: [] }, take: { args: ["count"] }, drop: { args: ["count"] },
  merge: { args: ["other"] }, shift: { args: ["by"] }, window: { args: ["count", "time", "step", "align", "partial"] }, group_by_time: { args: [] },
  fold: { args: ["start"], block: 3 }, scan: { args: ["start"], block: 3 }, sort_within_time: { args: [], block: 1 },
};

/** The next identity that comes from `id`. */
export function derive(context: Context, id: EventId | null): EventId {
  const { macro, stage, next } = context.run!, n = next.get(id?.text ?? "") ?? 0;
  next.set(id?.text ?? "", n + 1);
  return EventId.derived(macro, stage, id, n);
}
/** Marks that `id` itself goes on, so that the next ones are numbered from 1. */
const inherit = (context: Context, id: EventId) => { const { next } = context.run!; next.set(id.text, Math.max(1, next.get(id.text) ?? 0)); };

/** One stage of `|>`. */
export function pipe(value: Value, stage: A.Stage | A.Call, scope: Scope, context: Context): Value {
  const name = stage.name.text;
  if (value.t !== "stream") return fail(scope, stage, "type", `${name} needs events, not ${describe(value)}`);
  // Only the outermost macro gives names. What it uses inside belongs to it.
  if (context.run) return apply(value.v, stage, scope, context);
  context.run = { macro: name, stage: 0, next: new Map() };
  try { return apply(value.v, stage, scope, context); } finally { context.run = undefined; }
}

/** Runs the macros of a part, a track or a fragment. The first one has the number `from`. */
export function pipeline(items: Item[], stages: { stage: A.Stage | A.Call; scope: Scope }[], context: Context, from = 0): Item[] {
  stages.forEach(({ stage, scope }, n) => {
    const name = stage.name.text, step: Step = { kind: "macro", definition: name }, made = new Map<readonly Step[], Step[]>();
    context.run = { macro: name, stage: from + n, next: new Map() };
    let result: Value;
    try { result = apply(items, stage, scope, context); } finally { context.run = undefined; }
    if (result.t !== "stream" || result.v.some((i) => i.kind === "value")) return fail(scope, stage, "type", `${name} gives ${result.t === "stream" ? "values" : describe(result)}, and a part needs notes`);
    const seen = new Set<string>();
    items = result.v.map((i) => {
      if (seen.has(i.id.text)) return fail(scope, stage, "twice", `${name} gives the same event twice. Make copies with flat_map`);
      seen.add(i.id.text);
      let steps = made.get(i.made);
      if (!steps) made.set(i.made, steps = [...i.made, step]);
      return { ...i, made: steps };
    });
  });
  return items;
}

function apply(items: Item[], stage: A.Stage | A.Call, scope: Scope, context: Context): Value {
  const name = stage.name.text, args = stage.args ?? [], body = "body" in stage ? stage.body : undefined, stream = (v: Item[]): Value => ({ t: "stream", v: inOrder(v) });
  if (Object.hasOwn(OPERATORS, name)) return operator(items, name, stage, scope, context);
  if (body) return fail(scope, stage.name, "arguments", `${name} takes no block`);
  let result: Value;
  if (Object.hasOwn(STANDARD, name)) result = stream(standard(name, items, args, stage, scope, context));
  else {
    const found = scope.module.macros.get(name);
    if (!found) return fail(scope, stage.name, "unknown", `There is no macro ${name}${hint(name, [...scope.module.macros.keys(), ...Object.keys(STANDARD), ...Object.keys(OPERATORS)])}`);
    if (found.circle) throw found.circle;
    const { macro, module } = found, first = macro.parameters[0], input: Value = { t: "stream", v: items };
    if (!first) return fail(scope, stage.name, "arguments", `${name} takes no events`);
    if (first.type) conform(input, first.type, scope, stage, context);
    const names = bind(name, macro.parameters, args, stage, scope, module.scope, context, [input]);
    result = conform(block(macro.body, { module, up: module.scope, names }, context), macro.type, module.scope, macro.body.result, context);
  }
  if (result.t === "stream") count(result.v.length, stage, scope, context);
  return result;
}
function count(n: number, at: A.Span, scope: Scope, context: Context) {
  context.made += n;
  if (n > MOST || context.made > ALL) fail(scope, at, "items", "This makes too many events");
}

function operator(items: Item[], name: string, stage: A.Stage | A.Call, scope: Scope, context: Context): Value {
  const { args: wants, block: takes } = OPERATORS[name], args = stage.args ?? [], body = "body" in stage ? stage.body : undefined, parameters = ("parameters" in stage ? stage.parameters : undefined) ?? [];
  const given: Record<string, Value> = {}, places: Record<string, A.Span> = {}, stream = (v: Item[]): Value => ({ t: "stream", v });
  if (takes && !body) return fail(scope, stage, "arguments", `${name} needs a block: ${name} |$item| { … }`);
  if (!takes && body) return fail(scope, stage, "arguments", `${name} takes no block`);
  if (takes && parameters.length > takes) return fail(scope, parameters[takes], "arguments", `The block of ${name} gets at most ${takes} values`);
  args.forEach((arg, i) => {
    const key = arg.name?.text ?? wants[i];
    if (!key || !wants.includes(key)) return fail(scope, arg, "arguments", arg.name ? `${name} has no ${key}${hint(key, wants)}` : `${name} takes ${wants.length || "no"} arguments`);
    if (given[key]) return fail(scope, arg, "arguments", `${name} has ${key} already`);
    given[key] = evaluate(arg.value, scope, context);
    places[key] = arg.value;
  });
  const need = (key: string) => given[key] ?? fail(scope, stage, "arguments", `${name} needs ${key}`);
  const whole = (key: string, low: number): number => { const v = need(key); return v.t !== "int" ? fail(scope, places[key], "type", `${key} needs a whole number, not ${describe(v)}`) : v.v < low ? fail(scope, places[key], "range", `${key} is at least ${low}`) : v.v; };
  const length = (v: Value, at: A.Span) => inBeats(v, context) ?? fail(scope, at, "type", `This needs a length like 1/8, not ${describe(v)}`);
  const choice = (key: string, names: string[]) => { const v = given[key]; return !v ? names[0] : v.t === "name" && names.includes(v.v) ? v.v : fail(scope, places[key], "type", `${key} is one of ${names.join(", ")}`); };
  /** Runs the block. */
  const run = (...values: Value[]) => {
    const names = new Map<string, Value>();
    parameters.forEach((p, i) => names.set(p.text.slice(1), values[i]));
    return block(body!, { module: scope.module, up: scope, names }, context);
  };
  const number = (i: number): Value => ({ t: "int", v: i });
  const valued = (from: Item, id: EventId, value: Value): ValueItem => ({ kind: "value", id, at: from.at, duration: ratio(0), value, sources: from.sources, made: from.made });
  /** The event that a block gave for `from`. */
  const event = (from: Item, id: EventId, v: Value): Item => (v.t === "item" ? { ...v.v, id } : valued(from, id, v));

  switch (name) {
    case "map": return stream(inOrder(items.map((i, n) => event(i, i.id, run(itemValue(i), number(n))))));
    case "filter": return stream(items.filter((i, n) => { const v = run(itemValue(i), number(n)); return v.t === "bool" ? v.v : fail(scope, body!.result, "type", `filter needs true or false, not ${describe(v)}`); }));
    case "flat_map": {
      const out: Item[] = [];
      items.forEach((i, n) => {
        const list = run(itemValue(i), number(n));
        if (list.t !== "list" && list.t !== "stream") return fail(scope, body!.result, "type", `flat_map needs a list, not ${describe(list)}`);
        (list.t === "list" ? list.v : list.v.map(itemValue)).forEach((v, k) => {
          if (!k) inherit(context, i.id);
          out.push(event(i, k ? derive(context, i.id) : i.id, v));
        });
        if (out.length > MOST) count(out.length, stage, scope, context);
      });
      count(out.length, stage, scope, context);
      return stream(inOrder(out));
    }
    case "enumerate": return stream(items.map((i, n) => valued(i, i.id, { t: "list", v: [number(n), itemValue(i)] })));
    case "take": return stream(items.slice(0, whole("count", 0)));
    case "drop": return stream(items.slice(whole("count", 0)));
    case "merge": { const other = need("other"); return other.t === "stream" ? stream(inOrder([...items, ...other.v])) : fail(scope, places.other, "type", `merge needs events, not ${describe(other)}`); }
    case "shift": {
      const by = need("by");
      if (by.t === "unit" && by.unit === "s") return stream(inOrder(items.map((i) => ({ ...i, at: i.at.plus(secondsAsBeats(by.v, i, context)) }))));
      const beats = length(by, places.by);
      return stream(items.map((i) => ({ ...i, at: i.at.plus(beats) })));
    }
    case "fold": case "scan": {
      let state = need("start");
      const out = items.map((i, n) => { state = run(state, itemValue(i), number(n)); return name === "scan" ? valued(i, derive(context, i.id), state) : i; });
      return name === "scan" ? stream(out) : state;
    }
    case "sort_within_time": {
      const keys = new Map(items.map((i) => { const v = run(itemValue(i)), key = plain(v) ?? (v.t === "pitch" || v.t === "unit" || v.t === "class" ? v.v : v.t === "beats" ? v.v.value : v.t === "null" ? -Infinity : undefined); return [i, key ?? fail(scope, body!.result, "type", `${describe(v)} has no order`)] as const; }));
      return stream([...items].sort((a, b) => a.at.compare(b.at) || keys.get(a)! - keys.get(b)! || 0));
    }
    case "group_by_time": {
      const groups: Item[][] = [];
      for (const i of items) { const last = groups.at(-1); if (last && !last[0].at.compare(i.at)) last.push(i); else groups.push([i]); }
      return stream(groups.map((g, index) => valued(g[0], derive(context, g[0].id), { t: "window", index, items: g, start: g[0].at, end: g[0].at })));
    }
  }
  // window
  const keep = choice("partial", ["keep", "drop"]) === "keep", out: Item[] = [], add = (group: Item[], start = group[0].at, end = group.at(-1)!.at) => out.push(valued({ ...group[0], at: start }, derive(context, group[0].id), { t: "window", index: out.length, items: group, start, end }));
  if (given.count) {
    if (given.time || given.align) return fail(scope, stage, "arguments", "window has either count or time");
    const size = whole("count", 1), step = given.step ? whole("step", 1) : size;
    for (let n = 0; n < items.length; n += step) { const group = items.slice(n, n + size); if (keep || group.length === size) add(group); }
    return stream(out);
  }
  if (!items.length) return stream([]);
  const size = length(need("time"), places.time), step = given.step ? length(given.step, places.step) : size, align = choice("align", ["stream_start", "bar", "project"]), first = items[0].at, last = items.at(-1)!.at;
  if (size.n <= 0 || step.n <= 0) return fail(scope, places.step ?? places.time, "range", "A window is longer than 0");
  const place = context.place!, base = align === "stream_start" ? first : align === "bar" ? ratio(first.over(place.bar).floor()).times(place.bar) : ratio(first.plus(place.start).over(step).floor()).times(step).minus(place.start);
  for (let start = base; start.compare(last) <= 0; start = start.plus(step)) {
    const end = start.plus(size), group = items.filter((i) => i.at.compare(start) >= 0 && i.at.compare(end) < 0);
    if (group.length && (keep || end.compare(place.length) <= 0)) add(group, start, end);
    if (out.length > MOST) count(out.length, stage, scope, context);
  }
  return stream(out);
}

/** Beats of a time at the tempo where the event is. */
export function secondsAsBeats(seconds: number, i: Item, context: Context) {
  const place = context.place!;
  // The tempo inside a ramp has no exact form.
  return ratio(Math.round((seconds * place.bpm(place.start.plus(i.at)) / 60) * 2 ** 24), 2 ** 24);
}
