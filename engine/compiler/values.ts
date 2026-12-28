// Values of expressions, their units, and `let` functions (spec §4, §18, §62.8 to §62.14, §62.20).
import type * as A from "./ast.ts";
import { type Code, hint, Mistake, type Report } from "./diagnostics.ts";
import { type EventId, type Key, random } from "./ids.ts";
import { decimal, noteLength, Ratio, ratio, weight } from "./ratio.ts";
import { type Chord, type Item, type KeyContext, toneOf } from "./events.ts";

/** Seconds, hertz, decibels, beats per minute, semitones and bits. `ms`, `khz` and `cent` become these. */
export type Unit = "s" | "hz" | "db" | "bpm" | "st" | "bit";
export type Value =
  | { t: "null" } | { t: "bool"; v: boolean } | { t: "int" | "float"; v: number } | { t: "string" | "name"; v: string }
  | { t: "unit"; unit: Unit; v: number }
  | { t: "beats"; v: Ratio; /** As written, for a meter. */ text?: string } | { t: "bars"; v: Ratio }
  | { t: "pitch" | "class"; v: number } | { t: "id"; v: EventId }
  | { t: "list"; v: Value[] } | { t: "range"; low: Value; high: Value }
  | { t: "chord"; v: Chord } | { t: "voicing"; open: boolean; from: number }
  | { t: "item"; v: Item } | { t: "stream"; v: Item[] }
  | { t: "window"; index: number; items: Item[]; start: Ratio; end: Ratio }
  | { t: "content"; v: Content };

/** Something musical that a `let` names. It becomes notes where it is used. */
export interface Content {
  sort: "notes" | "drums" | "chords" | "lyrics" | "curve" | "effects" | "device";
  node: A.Pattern | A.Chords | A.Lyrics | A.Curve | A.Effects | A.Component;
  scope: Scope;
  stages: { stage: A.Stage | A.Call; scope: Scope }[];
  name: string;
}

export interface Module { uri: string; report: Report; scope: Scope; macros: Map<string, { macro: A.Macro; module: Module; circle?: Mistake }>; plugins: Map<string, { uri: string; at: A.Span }> }
/** A `let`. Its value is worked out when something needs it. */
export interface Binding { let: A.Let; scope: Scope; value?: Value; busy?: boolean; used?: boolean; circle?: Mistake }
export interface Scope { module: Module; up?: Scope; names: Map<string, Binding | Value>; /** Names that more than one import has. */ shared?: Set<string> }

/** Where the notes of a part are, for what depends on the bar, the tempo or the key. */
export interface Place {
  /** Of the section, in beats of the song. */
  start: Ratio;
  length: Ratio;
  /** Length of a bar, and of the beat that the meter counts. */
  bar: Ratio;
  beat: Ratio;
  songStart: Ratio;
  key?: KeyContext;
  bpm: (beat: Ratio) => number;
}
export interface Context {
  /** Runs one stage of `|>`. */
  pipe: (value: Value, stage: A.Stage | A.Call, scope: Scope, context: Context) => Value;
  place?: Place;
  /** Items that macros made so far. */
  made: number;
  /** Number of the last chord, so that its notes can be recognized. */
  group: number;
  /** The outermost macro at work, for the identity of what it makes. `next` counts what came from each event. */
  run?: { macro: string; stage: number; next: Map<string, number> };
}

export const isBinding = (x: Binding | Value): x is Binding => "let" in x;
export function fail(scope: Scope, at: A.Span, code: Code, message: string): never { throw new Mistake(scope.module.report, code, message, at); }
/** Runs `f`. A mistake is reported, and `other` takes the place of the result. */
export function attempt<T, U>(scope: Scope, at: A.Span, f: () => T, other: U): T | U {
  try { return f(); } catch (e) {
    if (e instanceof Mistake) e.add();
    else if (e instanceof RangeError && !/call stack/.test(e.message)) scope.module.report.add("exact", capital(e.message), at.from, at.to);
    else throw e;
    return other;
  }
}
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The settings that have a value. `state`, `files` and `slots` belong to a plugin and are a mistake anywhere else. */
export function* valued<More = never>(settings: A.Settings<More>, scope: Scope): Generator<A.Setting<More>> {
  for (const i of settings.items) {
    if (i.kind === "setting") yield i;
    else if (i.kind !== "bad") scope.module.report.add("place", `${i.kind} belongs to an instrument or an effect`, i.from, i.from + i.kind.length);
  }
}

const NULL: Value = { t: "null" };
export const bool = (v: boolean): Value => ({ t: "bool", v });
export const int = (v: number): Value => ({ t: "int", v });
export const float = (v: number): Value => ({ t: "float", v });
export const beats = (v: Ratio): Value => ({ t: "beats", v });

const UNITS: Record<string, [Unit, number]> = { s: ["s", 1], ms: ["s", 1e-3], hz: ["hz", 1], khz: ["hz", 1e3], db: ["db", 1], bpm: ["bpm", 1], st: ["st", 1], cent: ["st", 1e-2], bit: ["bit", 1] };
/** NUMBER or SIGNED. */
export function number(text: string): Value {
  const [, sign, digits, unit] = text.replaceAll("_", "").match(/^([+-]?)([\d.]+)(.*)$/)!, v = Number(sign === "-" ? `-${digits}` : digits);
  if (!unit) return digits.includes(".") ? float(v) : int(v);
  if (unit === "%") return float(v / 100);
  if (/^beats?$/.test(unit)) return beats(decimal(v));
  if (/^bars?$/.test(unit)) return { t: "bars", v: decimal(v) };
  const [name, scale] = UNITS[unit];
  // 1.2 * 1000 is not exactly 1200, but 1.2 / 0.001 or a decimal shift is.
  return { t: "unit", unit: name, v: scale === 1 ? v : Number(`${v}e${Math.log10(scale)}`) };
}

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** 0 to 11 may be left: `cb` is -1 and `b#` is 12. */
export function letter(text: string) {
  let v = LETTERS[text[0].toLowerCase()];
  for (const c of text.slice(1)) v += c === "#" ? 1 : c === "b" ? -1 : 0;
  return v;
}
/** `c4` is 60. */
export function pitch(text: string) { const [, name, octave] = text.match(/^([a-g][#b]*)(-?\d+)$/)!; return 12 * (Number(octave) + 1) + letter(name); }
export const octave = (v: number) => `${["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"][((Math.round(v) % 12) + 12) % 12]}${Math.floor(Math.round(v) / 12) - 1}`;

const NAMES: Record<Value["t"], string> = {
  null: "null", bool: "true or false", int: "a whole number", float: "a number", string: "a text", name: "a name", unit: "", beats: "a length", bars: "a number of bars", pitch: "a pitch", class: "a pitch class",
  id: "an ID", list: "a list", range: "a range", chord: "a chord", voicing: "a voicing", item: "an event", stream: "a stream", window: "a window", content: "",
};
const UNIT_NAMES: Record<Unit, string> = { s: "a time", hz: "a frequency", db: "decibels", bpm: "a tempo", st: "semitones", bit: "a bit depth" };
const SORTS: Record<Content["sort"], string> = { notes: "notes", drums: "drums", chords: "chords", lyrics: "lyrics", curve: "a curve", effects: "effects", device: "an instrument or an effect" };
export function describe(v: Value) { return v.t === "unit" ? UNIT_NAMES[v.unit] : v.t === "content" ? SORTS[v.v.sort] : v.t === "name" ? `the name ${v.v}` : NAMES[v.t]; }

/** A plain number, or undefined. */
export const plain = (v: Value): number | undefined => (v.t === "int" || v.t === "float" ? v.v : undefined);

/** Same kind of quantity, so that they can be added and compared. */
function pair(a: Value, b: Value): [number, number] | undefined {
  if ((a.t === "int" || a.t === "float") && (b.t === "int" || b.t === "float")) return [a.v, b.v];
  if (a.t === "unit" && b.t === "unit" && a.unit === b.unit) return [a.v, b.v];
  if (a.t === b.t && (a.t === "pitch" || a.t === "class")) return [a.v, (b as { v: number }).v];
  if (a.t === "beats" && b.t === "beats") return [Math.sign(a.v.compare(b.v)), 0];
  if (a.t === "bars" && b.t === "bars") return [Math.sign(a.v.compare(b.v)), 0];
}
function same(a: Value, b: Value): boolean | undefined {
  const both = pair(a, b);
  if (both) return both[0] === both[1];
  if (a.t === "null" || b.t === "null") return a.t === b.t;
  if ((a.t === "string" || a.t === "name") && (b.t === "string" || b.t === "name")) return a.v === b.v;
  if (a.t === "bool" && b.t === "bool") return a.v === b.v;
  if (a.t === "id" && b.t === "id") return a.v.text === b.v.text;
  if (a.t === "list" && b.t === "list") return a.v.length === b.v.length && a.v.every((x, i) => same(x, b.v[i]));
}
/** A finite result of the same kind as `like`. */
const amount = (like: Value, v: number): Value => (like.t === "unit" ? { ...like, v } : { t: "float", v });
const whole = (v: number, exact: boolean): Value => { if (exact && !Number.isSafeInteger(v)) throw new RangeError("this number is too large"); if (!Number.isFinite(v)) throw new RangeError("this number is not finite"); return exact ? int(v) : float(v); };

function arithmetic(op: string, a: Value, b: Value): Value | undefined {
  const x = plain(a), y = plain(b), ints = a.t === "int" && b.t === "int";
  if ((op === "/" || op === "%") && y === 0) throw new RangeError("this divides by 0");
  if (x !== undefined && y !== undefined) return op === "+" ? whole(x + y, ints) : op === "-" ? whole(x - y, ints) : op === "*" ? whole(x * y, ints) : op === "/" ? whole(x / y, false) : whole(x % y, ints);
  if (op === "+" || op === "-") {
    const sign = op === "+" ? 1 : -1;
    if (a.t === "unit" && b.t === "unit" && a.unit === b.unit) return amount(a, a.v + sign * b.v);
    if ((a.t === "beats" && b.t === "beats") || (a.t === "bars" && b.t === "bars")) return { t: a.t, v: sign > 0 ? a.v.plus(b.v) : a.v.minus(b.v) };
    if (a.t === "pitch" && b.t === "unit" && b.unit === "st") return { t: "pitch", v: a.v + sign * b.v };
    if (a.t === "pitch" && b.t === "pitch" && op === "-") return { t: "unit", unit: "st", v: a.v - b.v };
    return;
  }
  if (op === "%") return;
  if (op === "*" && x !== undefined) return arithmetic(op, b, a);
  if (y === undefined) return;
  if (a.t === "unit") return amount(a, op === "*" ? a.v * y : a.v / y);
  if (a.t !== "beats" && a.t !== "bars") return;
  if (b.t === "int") return { t: a.t, v: op === "*" ? a.v.times(ratio(y)) : a.v.over(ratio(y)) };
  if (op === "/" || y < 0 || y > 1) throw new RangeError("a length can only be multiplied by a whole number or by a number from 0 to 1");
  return { t: a.t, v: a.v.times(weight(y)) };
}

/** Evaluates an expression. */
export function evaluate(e: A.Value, scope: Scope, context: Context): Value {
  const of = (x: A.Expr) => evaluate(x, scope, context), no = (message: string, at: A.Span = e): never => fail(scope, at, "type", message);
  const truth = (x: A.Expr): boolean => { const v = of(x); return v.t === "bool" ? v.v : no(`This needs true or false, not ${describe(v)}`, x); };
  switch (e.kind) {
    case "number": return number(e.text);
    case "fraction": return { t: "beats", v: noteLength(e.text), text: e.text };
    case "pitch": return { t: "pitch", v: pitch(e.text) };
    case "string": return { t: "string", v: e.value };
    case "path": return e.text === "true" || e.text === "false" ? bool(e.text === "true") : e.text === "null" ? NULL : { t: "name", v: e.text };
    case "key": case "position": return { t: "name", v: e.text };
    case "component": return { t: "content", v: { sort: "device", node: e, scope, stages: [], name: e.path.text } };
    case "group": return of(e.of);
    case "list": return { t: "list", v: e.items.map(of) };
    case "range": return { t: "range", low: of(e.low), high: of(e.high) };
    case "ref": return reference(e, scope, context);
    case "call": return call(e, scope, context);
    case "field": return field(of(e.of), e.name.text, (message, code = "type") => fail(scope, e.name, code, message));
    case "index": {
      const list = of(e.of), at = of(e.at), items = list.t === "list" ? list.v : list.t === "stream" ? list.v.map(itemValue) : no(`${capital(describe(list))} has no items`, e.of);
      if (at.t !== "int") return no(`The number of an item is a whole number, not ${describe(at)}`, e.at);
      return items[at.v] ?? fail(scope, e.at, "range", `There is no item ${at.v}. The last one is ${items.length - 1}`);
    }
    case "with": {
      const v = of(e.of);
      if (v.t !== "item") return no(`${capital(describe(v))} has no items to change`, e.of);
      let item = v.v;
      for (const { name, value } of e.updates) {
        const next = of(value);
        item = update(item, name.text, next, (message, code = "type") => fail(scope, value, code, message), context);
      }
      return { t: "item", v: item };
    }
    case "unary": {
      const v = of(e.of);
      if (e.op === "!") return v.t === "bool" ? bool(!v.v) : no(`! needs true or false, not ${describe(v)}`);
      if (v.t !== "int" && v.t !== "float" && v.t !== "unit" && v.t !== "beats" && v.t !== "bars") return no(`${e.op} needs a number, not ${describe(v)}`);
      if (e.op === "+") return v;
      return v.t === "beats" || v.t === "bars" ? { t: v.t, v: new Ratio(-v.v.n, v.v.d) } : { ...v, v: v.v === 0 ? 0 : -v.v };
    }
    case "binary": {
      if (e.op === "&&") return bool(truth(e.left) && truth(e.right));
      if (e.op === "||") return bool(truth(e.left) || truth(e.right));
      const a = of(e.left), b = of(e.right);
      if (e.op === "==" || e.op === "!=") { const equal = same(a, b); return equal === undefined ? no(`${capital(describe(a))} cannot be compared with ${describe(b)}`) : bool(equal === (e.op === "==")); }
      if (/^[<>]/.test(e.op)) {
        const both = pair(a, b);
        if (!both) return no(`${capital(describe(a))} cannot be compared with ${describe(b)}`);
        return bool(e.op === "<" ? both[0] < both[1] : e.op === "<=" ? both[0] <= both[1] : e.op === ">" ? both[0] > both[1] : both[0] >= both[1]);
      }
      return arithmetic(e.op, a, b) ?? no(`${describe(a)} ${e.op} ${describe(b)} has no meaning`);
    }
    case "if": return truth(e.test) ? block(e.then, scope, context) : e.else.kind === "block" ? block(e.else, scope, context) : of(e.else);
    case "match": {
      const v = of(e.of);
      for (const arm of e.arms) {
        const { kind, text } = arm.pattern;
        const shape: Value | undefined = kind === "any" ? undefined : kind === "number" ? number(text) : kind === "string" ? { t: "string", v: JSON.parse(text) } : text === "true" || text === "false" ? bool(text === "true") : text === "null" ? NULL : { t: "name", v: text };
        if (shape && !same(v, shape)) continue;
        if (!arm.test || truth(arm.test)) return block(arm.body, scope, context);
      }
      return no("No case fits this value. Add a last case with _");
    }
    case "pipe": {
      const v = of(e.of);
      if (v.t === "content") {
        if (!["notes", "drums", "chords"].includes(v.v.sort)) return no(`${capital(describe(v))} cannot go through |>`, e.of);
        return { t: "content", v: { ...v.v, stages: [...v.v.stages, ...e.stages.map((stage) => ({ stage, scope }))] } };
      }
      return e.stages.reduce<Value>((value, stage) => context.pipe(value, stage, scope, context), v);
    }
    default: return no("This is not a value");
  }
}
/** A block with its own names. */
export function block(b: A.Block, scope: Scope, context: Context): Value {
  if (!b.lets.length) return evaluate(b.result, scope, context);
  const inner: Scope = { module: scope.module, up: scope, names: new Map() };
  for (const l of b.lets) inner.names.set(l.name.text, evaluate(l.value as A.Expr, inner, context));
  return evaluate(b.result, inner, context);
}

export function lookup(name: string, scope: Scope): Binding | Value | undefined {
  for (let s: Scope | undefined = scope; s; s = s.up) { const found = s.names.get(name); if (found) return found; }
}
export function* visible(scope: Scope) { for (let s: Scope | undefined = scope; s; s = s.up) yield* s.names.keys(); }

/** `$name` or `$name(…)`. */
export function reference(ref: A.Ref, scope: Scope, context: Context): Value {
  const found = lookup(ref.name, scope);
  if (!found) {
    for (let s: Scope | undefined = scope; s; s = s.up) if (s.shared?.has(ref.name)) return fail(scope, ref, "ambiguous", `More than one imported file has $${ref.name}`);
    return fail(scope, ref, "unknown", `There is no $${ref.name}${hint(ref.name, visible(scope))}`);
  }
  if (!isBinding(found)) return ref.args ? fail(scope, ref, "arguments", `$${ref.name} takes no arguments`) : found;
  const { let: { parameters, value } } = found;
  if (found.circle) throw found.circle;
  if (parameters) {
    if (!ref.args) return fail(scope, ref, "arguments", `$${ref.name} needs arguments: ${parameters.map((p) => p.name.text).join(", ")}`);
    const names = bind(ref.name, parameters, ref.args, ref, scope, found.scope, context);
    return let_(value, ref.name, { module: found.scope.module, up: found.scope, names }, context);
  }
  if (ref.args) return fail(scope, ref, "arguments", `$${ref.name} takes no arguments`);
  return (found.value ??= let_(value, ref.name, found.scope, context));
}
function let_(value: A.LetValue, name: string, scope: Scope, context: Context): Value {
  if (value.kind === "piped") {
    const node = value.of, stages = value.stages.map((stage) => ({ stage, scope }));
    return { t: "content", v: { sort: node.kind === "chords" ? "chords" : node.lanes ? "drums" : "notes", node, scope, stages, name } };
  }
  if (value.kind === "lyrics" || value.kind === "curve" || value.kind === "effects") return { t: "content", v: { sort: value.kind, node: value, scope, stages: [], name } };
  const v = evaluate(value, scope, context);
  return v.t === "content" ? { t: "content", v: { ...v.v, name: v.v.sort === "device" ? v.v.name : name } } : v;
}

/** Values of the parameters, by `$name`. The first ones may be given already. */
export function bind(what: string, parameters: A.Parameter[], args: A.Argument[], at: A.Span, caller: Scope, home: Scope, context: Context, given: Value[] = []): Map<string, Value> {
  const values = new Map<string, Value>(), name = (p: A.Parameter) => p.name.text.slice(1);
  given.forEach((v, i) => { if (parameters[i]) values.set(name(parameters[i]), v); });
  let next = given.length;
  for (const arg of args) {
    const p = arg.name ? parameters.find((p) => name(p) === arg.name!.text) : parameters[next++];
    if (!p) return fail(caller, arg, "arguments", arg.name ? `${what} has no ${arg.name.text}${hint(arg.name.text, parameters.map(name))}` : `${what} takes ${parameters.length - given.length} arguments`);
    if (values.has(name(p))) return fail(caller, arg, "arguments", `${what} has ${name(p)} already`);
    const v = evaluate(arg.value, caller, context);
    values.set(name(p), p.type ? conform(v, p.type, caller, arg.value, context) : v);
  }
  const inner: Scope = { module: home.module, up: home, names: values };
  for (const p of parameters) {
    if (values.has(name(p))) continue;
    if (!p.default) return fail(caller, at, "arguments", `${what} needs ${name(p)}`);
    const v = evaluate(p.default, inner, context);
    values.set(name(p), p.type ? conform(v, p.type, home, p.default, context) : v);
  }
  return values;
}

/** Limits of the number types. */
const SMALL: Record<string, [number, number]> = { UInt8: [0, 255], UInt16: [0, 65535], UInt32: [0, 2 ** 32 - 1], UInt64: [0, Infinity], Int8: [-128, 127], Int16: [-32768, 32767], Int32: [-(2 ** 31), 2 ** 31 - 1], Int: [-Infinity, Infinity], Int64: [-Infinity, Infinity] };
const SHARES: Record<string, [number, number]> = { Norm: [0, 1], Velocity: [0, 1], Expression: [0, 1], Pan: [-1, 1], Balance: [-1, 1], Width: [0, 2], Float: [-Infinity, Infinity] };
const MEASURES: Record<string, Unit> = { Db: "db", Hz: "hz", Time: "s", Bpm: "bpm", Semitone: "st", Interval: "st", Cent: "st", BitDepth: "bit" };
const LENGTHS = new Set(["BeatDuration", "MusicalTime", "MusicalDuration", "Duration", "Beat"]);

/** Every type that a parameter may have. */
export const TYPES = [...Object.keys(SMALL), ...Object.keys(SHARES), ...Object.keys(MEASURES), ...LENGTHS, "Bool", "String", "Pitch", "PitchClass", "Chord", "Notes", "Performance", "Chords", "Stream", "Range", "List"];

/** Whole beats, notes and bars as beats. */
export function inBeats(v: Value, context: Context): Ratio | undefined { return v.t === "beats" ? v.v : v.t === "bars" && context.place ? v.v.times(context.place.bar) : undefined; }

/** A value for a parameter of this type (spec §62.12), or a mistake. */
export function conform(v: Value, type: A.TypeName, scope: Scope, at: A.Span, context: Context): Value {
  const name = type.name.text, n = plain(v), no = (need: string): never => fail(scope, at, "type", `This needs ${need}, not ${describe(v)}`);
  if (name in SMALL) {
    if (v.t !== "int") return no("a whole number");
    const [low, high] = SMALL[name];
    return v.v < low || v.v > high ? fail(scope, at, "range", `${name} is from ${low} to ${high}`) : v;
  }
  if (name in SHARES) {
    if (n === undefined) return no("a number");
    const [low, high] = SHARES[name];
    return n < low || n > high ? fail(scope, at, "range", `${name} is from ${low} to ${high}`) : float(n);
  }
  if (name in MEASURES) return v.t === "unit" && v.unit === MEASURES[name] ? v : no(UNIT_NAMES[MEASURES[name]]);
  if (LENGTHS.has(name)) { const b = inBeats(v, context); return b ? beats(b) : no("a length like 1/8"); }
  switch (name) {
    case "Bool": return v.t === "bool" ? v : no("true or false");
    case "String": return v.t === "string" ? v : no("a text");
    case "Pitch": return v.t === "pitch" ? v : no("a pitch like c4");
    case "PitchClass": return v.t === "class" ? v : no("a pitch class");
    case "Chord": return v.t === "chord" ? v : no("a chord");
    case "Range": return v.t !== "range" ? no("a range like c3..c5") : type.of ? { t: "range", low: conform(v.low, type.of, scope, at, context), high: conform(v.high, type.of, scope, at, context) } : v;
    case "List": return v.t !== "list" ? no("a list") : type.of ? { t: "list", v: v.v.map((x) => conform(x, type.of!, scope, at, context)) } : v;
    case "Notes": case "Performance": return v.t === "stream" && !v.v.some((i) => i.kind !== "note") ? v : v.t === "stream" ? no("notes") : no("notes");
    case "Chords": return v.t === "stream" && !v.v.some((i) => i.kind !== "chord") ? v : no("chords");
    case "Stream": return v.t !== "stream" ? no("a stream") : type.of && ["NoteEvent", "ChordEvent"].includes(type.of.name.text) ? conform(v, { ...type, name: { ...type.name, text: type.of.name.text === "NoteEvent" ? "Notes" : "Chords" } }, scope, at, context) : v;
    default: return fail(scope, type, "unknown", `There is no type ${name}${hint(name, TYPES)}`);
  }
}

// Fields of events --------------------------------------------------------------------------------------------------

type No = (message: string, code?: Code) => never;
const stream = (v: Item[]): Value => ({ t: "stream", v });
/** What a block of a macro gets for an item. */
export const itemValue = (i: Item): Value => (i.kind === "value" ? i.value : { t: "item", v: i });
/** Any value of a note attribute as it is kept in an event. */
const back = (v: unknown): Value => v === undefined || v === null ? NULL : typeof v === "number" ? float(v) : typeof v === "boolean" ? bool(v) : typeof v === "string" ? { t: "string", v } : v as Value;

function field(v: Value, name: string, no: No): Value {
  const unknown = (names: string[]) => no(`There is no ${name} here${hint(name, names)}`, "unknown");
  if (v.t === "window") return name === "index" ? int(v.index) : name === "items" ? stream(v.items) : name === "start" || name === "end" ? beats(v[name]) : unknown(["index", "items", "start", "end"]);
  if (v.t === "range") return name === "start" ? v.low : name === "end" ? v.high : unknown(["start", "end"]);
  if (v.t === "chord") return name === "root" || name === "bass" ? { t: "class", v: v.v[name] } : name === "pitch_class_mask" ? int(v.v.mask) : name === "symbol" ? { t: "string", v: v.v.symbol } : unknown(["root", "bass", "pitch_class_mask", "symbol"]);
  if (v.t !== "item") return no(`${capital(describe(v))} has no ${name}`);
  const i = v.v;
  if (name === "id") return { t: "id", v: i.id };
  if (name === "time" || name === "at" || name === "start") return beats(i.at);
  if (name === "value" && i.kind === "value") return i.value;
  if (i.kind === "value") return field(i.value, name, no);
  if (name === "duration") return beats(i.duration);
  if (name === "end") return beats(i.at.plus(i.duration));
  if (i.kind === "chord") {
    if (name === "chord" || name === "current") return { t: "chord", v: i.chord };
    if (name === "previous" || name === "next") return i[name] ? { t: "chord", v: i[name] } : NULL;
    if (name === "index") return int(i.index);
    return field({ t: "chord", v: i.chord }, name, no);
  }
  if (name === "pitch") return i.pitch === undefined ? NULL : { t: "pitch", v: i.pitch };
  if (name === "velocity") return float(i.velocity);
  if (name === "articulation") return back(i.articulation);
  if (name === "lane" || name === "voice") return back(name === "lane" ? i.lane : i.voice);
  if (name in i.attributes) return back(i.attributes[name]);
  if (["expression", "pressure", "timbre", "pan", "gate", "string", "fret", "technique"].includes(name)) return NULL;
  return unknown(["id", "time", "duration", "pitch", "velocity", "articulation", "expression", ...Object.keys(i.attributes)]);
}

function update(i: Item, name: string, v: Value, no: No, context: Context): Item {
  if (name === "time" || name === "at" || name === "start" || name === "duration") {
    const b = inBeats(v, context);
    if (!b) return no(`${name} needs a length like 1/8, not ${describe(v)}`);
    if (name !== "duration") return { ...i, at: b };
    if (i.kind === "value") return no("This has no duration");
    return b.n < 0 ? no("A duration cannot be less than 0", "range") : { ...i, duration: b };
  }
  if (i.kind !== "note") return no(`There is no ${name} to change here`, "unknown");
  const share = (low: number, high: number) => { const n = plain(v); return n === undefined ? no(`${name} needs a number, not ${describe(v)}`) : n < low || n > high ? no(`${name} is from ${low} to ${high}`, "range") : n; };
  if (name === "velocity") return { ...i, velocity: share(0, 1) };
  if (name === "pitch") return v.t === "pitch" && i.pitch !== undefined ? { ...i, pitch: v.v } : no(`pitch needs a pitch like c4, not ${describe(v)}`);
  if (name === "articulation") return v.t === "string" || v.t === "name" ? { ...i, articulation: v.v } : v.t === "null" ? { ...i, articulation: undefined } : no(`articulation needs a name, not ${describe(v)}`);
  if (["expression", "pressure", "timbre"].includes(name)) return { ...i, attributes: { ...i.attributes, [name]: share(0, 1) } };
  if (name === "pan") return { ...i, attributes: { ...i.attributes, pan: share(-1, 1) } };
  if (name === "gate") { const gate = share(0, 2); return gate ? { ...i, attributes: { ...i.attributes, gate } } : no("gate is more than 0", "range"); }
  return no(`There is no ${name} to change here${hint(name, ["time", "duration", "pitch", "velocity", "articulation", "expression", "pressure", "timbre", "pan", "gate"])}`, "unknown");
}

// Functions ---------------------------------------------------------------------------------------------------------

export const EASES: Record<string, (t: number) => number> = {
  step: (t) => (t < 1 ? 0 : 1), linear: (t) => t, ease_in: (t) => t * t, ease_out: (t) => 1 - (1 - t) ** 2, ease_in_out: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
};
export const even = (x: number) => { const low = Math.floor(x), rest = x - low; return rest > 0.5 || (rest === 0.5 && low % 2) ? low + 1 : low; };
const ROUNDS: Record<string, (x: number) => number> = { floor: Math.floor, ceil: Math.ceil, round: even, trunc: Math.trunc };
const DEGREES: Record<string, number> = { third: 3, fifth: 5, seventh: 7, ninth: 9 };
/** Parameters of the built-in functions. */
export const FUNCTIONS: Record<string, string[]> = {
  ...Object.fromEntries(Object.keys(EASES).map((name) => [name, ["t"]])), ...Object.fromEntries(["root", "bass", ...Object.keys(DEGREES)].map((name) => [name, ["ctx"]])),
  abs: ["x"], min: ["a", "b"], max: ["a", "b"], clamp: ["x", "lo", "hi"], lerp: ["a", "b", "t"], float: ["x"], int: ["x", "rounding"],
  rand: ["seed", "key"], rand_range: ["seed", "key", "min", "max"], rand_bool: ["seed", "key", "probability"], tone: ["ctx", "n"], degree: ["ctx", "n"], close: ["from"], open: ["from"],
};

/** What a random number depends on. */
function key(v: Value): Key | undefined {
  if (v.t === "bool" || v.t === "string" || v.t === "int" || v.t === "id") return v.v;
  if (v.t === "name") return v.v;
  if (v.t === "list") { const keys = v.v.map(key); return keys.includes(undefined) ? undefined : keys as Key[]; }
}

function call(c: A.Call, scope: Scope, context: Context): Value {
  const name = c.name.text, wants = FUNCTIONS[name];
  if (!Object.hasOwn(FUNCTIONS, name)) return fail(scope, c.name, "unknown", lookup(name, scope) ? `Write $${name} for a let` : `There is no function ${name}${hint(name, Object.keys(FUNCTIONS))}`);
  const values: Value[] = [], places: A.Span[] = [];
  let next = 0;
  for (const arg of c.args) {
    const i = arg.name ? wants.indexOf(arg.name.text) : next++;
    if (i < 0 || i >= wants.length) return fail(scope, arg, "arguments", arg.name ? `${name} has no ${arg.name.text}${hint(arg.name.text, wants)}` : `${name} takes ${wants.length} arguments`);
    if (values[i]) return fail(scope, arg, "arguments", `${name} has ${wants[i]} already`);
    values[i] = evaluate(arg.value, scope, context);
    places[i] = arg.value;
  }
  const missing = wants.findIndex((w, i) => !values[i] && w !== "rounding");
  if (missing >= 0) return fail(scope, c, "arguments", `${name} needs ${wants[missing]}`);
  const no = (i: number, need: string): never => fail(scope, places[i] ?? c, "type", `${name} needs ${need}, not ${describe(values[i])}`);
  const num = (i: number) => plain(values[i]) ?? no(i, "a number"), share = (i: number) => { const n = num(i); return n >= 0 && n <= 1 ? n : fail(scope, places[i], "range", `${name} needs a number from 0 to 1`); };
  const whole = (i: number) => { const v = values[i]; return v.t === "int" ? v.v : no(i, "a whole number"); };
  const less = (i: number, k: number) => { const both = pair(values[i], values[k]); return both ? both[0] <= both[1] : no(k, `the same kind of value as ${wants[i]}`); };
  if (name in EASES) return float(EASES[name](share(0)));
  const chord = () => { const v = values[0]; return v.t === "chord" ? v.v : v.t === "item" && v.v.kind === "chord" ? v.v.chord : no(0, "a chord"); };
  if (name in DEGREES) { const c0 = chord(), tone = toneOf(c0, DEGREES[name]); return typeof tone === "string" ? fail(scope, c, "chord", tone) : { t: "class", v: (c0.root + tone + 12) % 12 }; }
  const random_ = () => { const k = key(values[1]); return random(whole(0), k ?? no(1, "a text, a whole number, an ID or a list of them")); };
  const between = (low: Value, high: Value, t: number): Value => {
    const span = arithmetic("-", high, low);
    if (!span) return no(1, `the same kind of value as ${wants[0]}`);
    const part = span.t === "int" ? float(span.v * t) : arithmetic("*", span, float(t))!;
    return arithmetic("+", low, part)!;
  };
  switch (name) {
    case "root": case "bass": return { t: "class", v: chord()[name] };
    case "tone": { const c0 = chord(), tone = c0.tones[whole(1) - 1]; return tone ? { t: "class", v: (c0.root + tone.semitones) % 12 } : fail(scope, places[1], "range", `${c0.symbol} has ${c0.tones.length} tones`); }
    case "degree": {
      const k = context.place?.key;
      if (!k) return fail(scope, c, "chord", "degree needs the key of the song");
      const scale = [...Array(12).keys()].filter((i) => k.mask >> i & 1), step = scale[whole(1) - 1];
      return step === undefined ? fail(scope, places[1], "range", `${k.name} has ${scale.length} degrees`) : { t: "class", v: (k.tonic + step) % 12 };
    }
    case "abs": { const v = values[0], zero = pair(v, v); return !zero || v.t === "pitch" || v.t === "class" ? no(0, "a number") : v.t === "beats" || v.t === "bars" ? { t: v.t, v: v.v.n < 0 ? ratio(-v.v.n, v.v.d) : v.v } : { ...v, v: Math.abs((v as { v: number }).v) } as Value; }
    case "min": return less(0, 1) ? values[0] : values[1];
    case "max": return less(0, 1) ? values[1] : values[0];
    case "clamp": if (!less(1, 2)) return fail(scope, places[2], "range", "clamp needs lo to be at most hi"); return less(0, 1) ? values[1] : less(0, 2) ? values[0] : values[2];
    case "lerp": return between(values[0], values[1], share(2));
    case "float": return float(num(0));
    case "int": { const how = values[1], f = how ? how.t === "name" && ROUNDS[how.v] || no(1, "floor, ceil, round or trunc") : undefined, x = num(0); return Number.isInteger(x) ? int(x) : f ? int(f(x)) : fail(scope, c, "arguments", "int needs rounding: floor, ceil, round or trunc"); }
    case "rand": return float(random_());
    case "rand_range": if (!less(2, 3)) return fail(scope, places[3], "range", "rand_range needs min to be at most max"); return between(values[2], values[3], random_());
    case "rand_bool": return bool(random_() < share(2));
    default: { const v = values[0]; return v.t === "pitch" ? { t: "voicing", open: name === "open", from: v.v } : no(0, "a pitch like c4"); }
  }
}
