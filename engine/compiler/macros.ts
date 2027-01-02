// What the operators of `|>` do with streams and lists, and how the macros of a part run one after another (spec §19).
import type * as A from "./ast.ts";
import { run as runStage } from "./convert.ts";
import { hint } from "./diagnostics.ts";
import { type ChordItem, inOrder, type Item, type NoteItem, type Step, type ValueItem } from "./events.ts";
import { EventId } from "./ids.ts";
import { greatest, least, type Ratio, ratio } from "./ratio.ts";
import { arithmetic, beats, bool, type Context, count, describe, fail, inBeats, int, itemValue, MOST, NO_ID, NULL, order, plain, type Scope, type Value } from "./values.ts";

/** Parameters of the operators, after the stream. The ones with a block say how many values it gets. `bare` ones also work without it. */
export const OPERATORS: Record<string, { args: string[]; block?: number; bare?: true }> = {
  map: { args: [], block: 2 }, filter: { args: [], block: 2 }, flat_map: { args: [], block: 2 }, enumerate: { args: [] }, take: { args: ["count"] }, drop: { args: ["count"] },
  merge: { args: ["other"] }, shift: { args: ["by"] }, window: { args: ["count", "time", "step", "align", "partial"] }, group_by_time: { args: [] },
  fold: { args: ["start"], block: 3 }, scan: { args: ["start"], block: 3 }, sort_within_time: { args: [], block: 1 },
  count: { args: [] }, sum: { args: [] }, rotate: { args: ["by"] }, sort: { args: [], block: 2, bare: true }, unique: { args: [] }, min_by: { args: [], block: 2 },
  ahead: { args: [] }, hits: { args: ["rhythm", "letters", "cell"] },
};
/** The operators that also work on a list. */
export const LISTS = new Set(["map", "filter", "flat_map", "take", "drop", "fold", "scan", "count", "sum", "rotate", "sort", "unique", "min_by"]);
/** What a stage has beside its input: the values of its arguments, and its block. */
export interface Given { args: Value[]; run?: (a: Value, b: Value, c: Value) => Value }

/** The next identity that comes from `id`. */
export function derive(context: Context, id: EventId | null): EventId {
  const { macro, stage, next } = context.run!, n = next.get(id?.text ?? "") ?? 0;
  next.set(id?.text ?? "", n + 1);
  return EventId.derived(macro, stage, id, n);
}
/** Marks that `id` itself goes on, so that the next ones are numbered from 1. */
const inherit = (context: Context, id: EventId) => { const { next } = context.run!; next.set(id.text, Math.max(1, next.get(id.text) ?? 0)); };

/** Runs the macros of a part, a track or a fragment. The first one has the number `from`. */
export function pipeline(items: Item[], stages: { stage: A.Stage | A.Call; scope: Scope }[], context: Context, from = 0): Item[] {
  stages.forEach(({ stage, scope }, n) => {
    const name = stage.name.text, step: Step = { kind: "macro", definition: name }, made = new Map<readonly Step[], Step[]>();
    context.run = { macro: name, stage: from + n, next: new Map() };
    let result: Value;
    try { result = runStage(stage, { t: "stream", v: items }, scope, context); } finally { context.run = undefined; }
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

/** Chords with the one that the next section begins with, if it is known and not there yet. */
export function further(items: Item[], context: Context, identity = (_: ChordItem, last: Item) => derive(context, last.id)): Item[] {
  const { after, length } = context.place!, last = items.at(-1);
  return !after || last?.kind !== "chord" || last.ahead ? items : [...items, { ...after, id: identity(after, last), at: length, index: last.index + 1, previous: last.chord, sources: last.sources, made: last.made, ahead: true }];
}

/** Values of the arguments by their names. */
function read(name: string, stage: A.Stage | A.Call, values: Value[], scope: Scope, context: Context) {
  const { args: wants } = OPERATORS[name], given: Record<string, Value> = {}, places: Record<string, A.Span> = {};
  (stage.args ?? []).forEach((arg, i) => {
    const key = arg.name?.text ?? wants[i];
    if (!key || !wants.includes(key)) return fail(scope, arg, "arguments", arg.name ? `${name} has no ${key}${hint(key, wants)}` : `${name} takes ${wants.length || "no"} arguments`);
    if (given[key]) return fail(scope, arg, "arguments", `${name} has ${key} already`);
    given[key] = values[i];
    places[key] = arg.value;
  });
  const need = (key: string) => given[key] ?? fail(scope, stage, "arguments", `${name} needs ${key}`);
  return {
    given, places, need,
    whole: (key: string, low = -Infinity): number => { const v = need(key); return v.t !== "int" ? fail(scope, places[key], "type", `${key} needs a whole number, not ${describe(v)}`) : v.v < low ? fail(scope, places[key], "range", `${key} is at least ${low}`) : v.v; },
    length: (v: Value, at: A.Span) => inBeats(v, context) ?? fail(scope, at, "type", `This needs a length like 1/8, not ${describe(v)}`),
    choice: (key: string, names: string[]) => { const v = given[key]; return !v ? names[0] : v.t === "name" && names.includes(v.v) ? v.v : fail(scope, places[key], "type", `${key} is one of ${names.join(", ")}`); },
    text: (key: string) => { const v = need(key); return v.t === "string" ? v.v : fail(scope, places[key], "type", `${key} needs a text, not ${describe(v)}`); },
  };
}

/** An operator on a list. The result is a list too, or one value. */
export function listed(items: Value[], name: string, stage: A.Stage | A.Call, { args, run }: Given, scope: Scope, context: Context): Value {
  // A block runs these very often, and most of them take nothing.
  const given = stage.args?.length || OPERATORS[name].args.length ? read(name, stage, args, scope, context) : undefined, at = "body" in stage && stage.body ? stage.body.result : stage;
  const list = (v: Value[]): Value => { count(v.length, stage, scope, context); return { t: "list", v }; }, each = (x: Value, i: number) => run!(x, int(i), NULL);
  const compare = (a: Value, b: Value) => order(a, b) ?? fail(scope, at, "type", `${describe(a)} and ${describe(b)} have no order`);
  switch (name) {
    case "map": return list(items.map(each));
    case "filter": return list(items.filter((x, i) => { const v = each(x, i); return v.t === "bool" ? v.v : fail(scope, at, "type", `filter needs true or false, not ${describe(v)}`); }));
    case "flat_map": {
      const out: Value[] = [];
      items.forEach((x, i) => {
        const v = each(x, i);
        if (v.t !== "list" && v.t !== "stream") return fail(scope, at, "type", `flat_map needs a list, not ${describe(v)}`);
        for (const y of v.v) out.push(v.t === "list" ? y as Value : itemValue(y as Item));
        if (out.length > MOST) count(out.length, stage, scope, context);
      });
      return list(out);
    }
    case "take": return list(items.slice(0, given!.whole("count", 0)));
    case "drop": return list(items.slice(given!.whole("count", 0)));
    case "fold": return items.reduce((state, x, i) => run!(state, x, int(i)), given!.need("start"));
    case "scan": { let state = given!.need("start"); return list(items.map((x, i) => (state = run!(state, x, int(i))))); }
    case "count": return int(items.length);
    case "sum": return items.length ? items.reduce((a, b) => arithmetic("+", a, b) ?? fail(scope, stage, "type", `${describe(a)} + ${describe(b)} has no meaning`)) : fail(scope, stage, "range", "sum needs at least one value");
    case "rotate": { const by = given!.whole("by"), from = items.length && ((by % items.length) + items.length) % items.length; return list([...items.slice(from), ...items.slice(0, from)]); }
    case "sort": { const keys = items.map((x, i) => ({ x, key: run ? each(x, i) : x })); return list(keys.sort((a, b) => compare(a.key, b.key)).map(({ x }) => x)); }
    case "unique": {
      const sorted = items.map((x, i) => ({ x, i })).sort((a, b) => compare(a.x, b.x) || a.i - b.i), first = new Set<number>();
      sorted.forEach(({ x, i }, k) => { if (!k || compare(sorted[k - 1].x, x)) first.add(i); });
      return list(items.filter((_, i) => first.has(i)));
    }
    default: { // min_by
      let best = NULL, least: Value | undefined;
      items.forEach((x, i) => { const key = each(x, i); if (!least) compare(key, key); if (!least || compare(key, least) < 0) { best = x; least = key; } });
      return best;
    }
  }
}

/** An operator on a stream. */
export function operator(items: Item[], name: string, stage: A.Stage | A.Call, { args, run: does }: Given, scope: Scope, context: Context): Value {
  const { given, places, need, whole, length, choice, text } = read(name, stage, args, scope, context), body = "body" in stage ? stage.body : undefined, stream = (v: Item[]): Value => ({ t: "stream", v });
  const run = (a: Value, b: Value = NULL, c: Value = NULL) => does!(a, b, c), number = int;
  const valued = (from: Item, id: EventId, value: Value): ValueItem => ({ kind: "value", id, at: from.at, duration: ratio(0), value, sources: from.sources, made: from.made, ...(from.ahead && { ahead: true }) });
  const chords = new Map<string, number>();
  /** A note that the function `note` made for `from`. The ones at the same place are one chord. */
  const fresh = (from: Item, id: EventId, v: NoteItem): Item => {
    const key = `${from.id.text} ${v.at}`, chord = chords.get(key) ?? ++context.group;
    chords.set(key, chord);
    return { ...v, id, chord, sources: from.sources, made: from.made, ...(from.ahead && { ahead: true }) };
  };
  /** The event that a block gave for `from`. */
  const event = (from: Item, id: EventId, v: Value): Item => (v.t !== "item" ? valued(from, id, v) : v.v.id === NO_ID ? fresh(from, id, v.v as NoteItem) : { ...v.v, id, ahead: from.ahead });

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
    case "count": case "sum": case "rotate": case "sort": case "unique": case "min_by": return listed(items.map(itemValue), name, stage, { args, run: does }, scope, context);
    case "ahead": {
      if (items.some((i) => i.kind !== "chord")) return fail(scope, stage, "type", "ahead needs chords");
      return stream(further(items, context));
    }
    case "hits": return stream(hits(items, text("rhythm"), text("letters"), given.cell ? length(given.cell, places.cell) : ratio(1, 2), (key, message) => fail(scope, places[key] ?? stage, "range", message), context).map(({ letter, time, duration, accent, items: group }, index) => {
      const from = group[0], value: Record<string, Value> = { index: int(index), letter: { t: "string", v: letter }, time: beats(time), duration: beats(duration), end: beats(time.plus(duration)), accent: bool(accent), items: { t: "stream", v: group } };
      return { ...valued({ ...from, ahead: undefined }, derive(context, from.id), { t: "record", name: "a hit", v: value }), at: time };
    }));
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

/** One character of a rhythm that counts, with the marks before it. */
interface Cell { letter: string; accent: boolean; early: boolean }
function cells(rhythm: string, letters: string, no: (message: string) => never): Cell[] {
  const out: Cell[] = [];
  let accent = false, early = false;
  for (const letter of rhythm) {
    const mark = accent ? ">" : "^";
    if (letter === ">" || letter === "^") {
      if (letter === ">" ? accent : early) no(`${letter} stands twice before one letter`);
      if (letter === ">") accent = true; else early = true;
      continue;
    }
    if (letter !== "." && letter !== "~" && !letters.includes(letter)) no(`This rhythm has ${[...letters, ".", "~", ">", "^"].join(" ")}, and not ${letter}`);
    if ((accent || early) && (letter === "." || letter === "~")) no(`A letter comes after ${mark}, and not ${letter}`);
    out.push({ letter, accent, early });
    accent = early = false;
  }
  if (accent || early) no(`A letter comes after ${accent ? ">" : "^"}`);
  return out;
}
/** A letter of a rhythm that sounds, and what it sounds. */
export interface Hit<T extends Item> { letter: string; time: Ratio; duration: Ratio; accent: boolean; items: T[] }
/** Lays a rhythm over chords or notes (spec §19.3). What begins at one place sounds together, until the next of them begins. */
export function hits<T extends Item>(items: T[], rhythm: string, letters: string, cell: Ratio, no: (key: string, message: string) => never, context: Context): Hit<T>[] {
  const { bar, length } = context.place!;
  if (/[.~>^]/.test(letters)) no("letters", "letters cannot have . ~ > or ^");
  if (cell.n <= 0) no("cell", "cell is more than 0");
  const row = cells(rhythm, letters, (message) => no("rhythm", message)), bars = cell.times(ratio(row.length)).over(bar);
  if (!row.length || bars.d !== 1) no("rhythm", row.length ? `This rhythm is ${bars} bars long. It fills whole bars` : "This rhythm is empty");
  const groups: { at: Ratio; end: Ratio; items: T[] }[] = [], out: Hit<T>[] = [];
  for (const i of items) {
    const last = groups.at(-1), end = i.at.plus(i.duration);
    if (last && !last.at.compare(i.at)) { last.items.push(i); last.end = greatest(last.end, end); } else { if (last) last.end = least(last.end, i.at); groups.push({ at: i.at, end, items: [i] }); }
  }
  if (!groups.length) return out;
  // The rhythm counts from the bar line before the first group.
  const start = bar.times(ratio(groups[0].at.over(bar).floor())), place = (k: number) => least(length, start.plus(cell.times(ratio(k)))), held = (k: number) => row[k % row.length].letter === "~";
  let now = 0;
  for (let k = 0, from = start; from.compare(length) < 0; from = place(k)) {
    const { letter, accent, early } = row[k++ % row.length];
    if (letter === "." || letter === "~") continue;
    while (held(k) && place(k).compare(length) < 0) k++;
    const to = place(k);
    while (now < groups.length && groups[now].end.compare(from) <= 0) now++;
    // An early letter takes the group that begins before it ends.
    const next = early ? groups.findIndex((g, i) => i >= now && g.at.compare(from) > 0 && g.at.compare(to) <= 0) : -1;
    for (let g = next < 0 ? now : next, first = true; g < groups.length; g++) {
      const time = g === next ? from : greatest(from, groups[g].at), end = least(to, groups[g].end);
      if (time.compare(to) >= 0) break;
      if (end.compare(time) <= 0) continue;
      out.push({ letter, time, duration: end.minus(time), accent: accent && first, items: groups[g].items });
      if (out.length > MOST) return out;
      first = false;
    }
  }
  return out;
}

/** Beats of a time at the tempo where the event is. */
export function secondsAsBeats(seconds: number, i: Item, context: Context) {
  const place = context.place!;
  // The tempo inside a ramp has no exact form.
  return ratio(Math.round((seconds * place.bpm(place.start.plus(i.at)) / 60) * 2 ** 24), 2 ** 24);
}
