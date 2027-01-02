// Values, their units and types, and the fields of events (spec §4, §18, §62.12, §62.13). convert.ts works expressions out.
import type * as A from "./ast.ts";
import type { Callee } from "./convert.ts";
import { type Code, hint, Mistake, type Report } from "./diagnostics.ts";
import type { Chord, ChordItem, Item, KeyContext } from "./events.ts";
import { EventId } from "./ids.ts";
import { decimal, type Ratio, ratio, weight } from "./ratio.ts";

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
  | { t: "record"; /** What it is, in words. */ name: "a tone" | "a hit" | "a shape"; v: Record<string, Value> }
  | { t: "content"; v: Content };

/** Something musical that a `let` names. It becomes notes where it is used. */
export interface Content {
  sort: "notes" | "drums" | "chords" | "lyrics" | "curve" | "effects" | "device";
  node: A.Pattern | A.Chords | A.Lyrics | A.Curve | A.Effects | A.Component;
  scope: Scope;
  stages: { stage: A.Stage | A.Call; scope: Scope }[];
  name: string;
}

export interface Module { uri: string; report: Report; scope: Scope; macros: Map<string, { macro: A.Macro; module: Module; circle?: Mistake; /** Ready to run, once something uses it. */ callee?: Callee }>; plugins: Map<string, { uri: string; at: A.Span }> }
/** A `let`. Its value is worked out when something needs it. */
export interface Binding { let: A.Let; scope: Scope; value?: Value; busy?: boolean; used?: boolean; circle?: Mistake; /** With parameters: ready to run, once something uses it. */ callee?: Callee }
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
  /** The chord that the section after this one begins with. */
  after?: ChordItem;
}
export interface Context {
  place?: Place;
  /** Items that macros made so far. */
  made: number;
  /** Number of the last chord, so that its notes can be recognized. */
  group: number;
  /** The outermost macro at work, for the identity of what it makes. `next` counts what came from each event. */
  run?: { macro: string; stage: number; next: Map<string, number> };
  /** Shapes on a guitar that were chosen so far. */
  shapes?: Map<string, number[] | null | undefined>;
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
export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The settings that have a value. `state`, `files` and `slots` belong to a plugin and are a mistake anywhere else. */
export function* valued<More = never>(settings: A.Settings<More>, scope: Scope): Generator<A.Setting<More>> {
  for (const i of settings.items) {
    if (i.kind === "setting") yield i;
    else if (i.kind !== "bad") scope.module.report.add("place", `${i.kind} belongs to an instrument or an effect`, i.from, i.from + i.kind.length);
  }
}

/** Most items that one list or stream has, and all of them together (spec §19.5). */
export const MOST = 1_000_000;
const ALL = 10_000_000;
/** Counts what macros make, and ends a song that makes too much. */
export function count(n: number, at: A.Span, scope: Scope, context: Context) {
  context.made += n;
  if (n > MOST || context.made > ALL) fail(scope, at, "items", "This makes too many events or values");
}

export const NULL: Value = { t: "null" };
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
  id: "an ID", list: "a list", range: "a range", chord: "a chord", voicing: "a voicing", item: "an event", stream: "a stream", window: "a window", record: "", content: "",
};
const UNIT_NAMES: Record<Unit, string> = { s: "a time", hz: "a frequency", db: "decibels", bpm: "a tempo", st: "semitones", bit: "a bit depth" };
const SORTS: Record<Content["sort"], string> = { notes: "notes", drums: "drums", chords: "chords", lyrics: "lyrics", curve: "a curve", effects: "effects", device: "an instrument or an effect" };
export function describe(v: Value) { return v.t === "unit" ? UNIT_NAMES[v.unit] : v.t === "content" ? SORTS[v.v.sort] : v.t === "name" ? `the name ${v.v}` : v.t === "record" ? v.name : NAMES[v.t]; }

/** A plain number, or undefined. */
export const plain = (v: Value): number | undefined => (v.t === "int" || v.t === "float" ? v.v : undefined);

/** A pitch without its octave, or a place on the circle of 12. */
export const mod = (n: number) => ((n % 12) + 12) % 12;

/** Same kind of quantity, so that they can be added and compared. */
export function pair(a: Value, b: Value): [number, number] | undefined {
  if ((a.t === "int" || a.t === "float") && (b.t === "int" || b.t === "float")) return [a.v, b.v];
  if (a.t === "unit" && b.t === "unit" && a.unit === b.unit) return [a.v, b.v];
  if (a.t === b.t && (a.t === "pitch" || a.t === "class")) return [a.v, (b as { v: number }).v];
  if (a.t === "beats" && b.t === "beats") return [Math.sign(a.v.compare(b.v)), 0];
  if (a.t === "bars" && b.t === "bars") return [Math.sign(a.v.compare(b.v)), 0];
}
export function same(a: Value, b: Value): boolean | undefined {
  if (a.t === "null" || b.t === "null") return a.t === b.t;
  if (a.t === "int" && b.t === "int") return a.v === b.v;
  const both = pair(a, b);
  if (both) return both[0] === both[1];
  if ((a.t === "string" || a.t === "name") && (b.t === "string" || b.t === "name")) return a.v === b.v;
  if (a.t === "bool" && b.t === "bool") return a.v === b.v;
  if (a.t === "id" && b.t === "id") return a.v.text === b.v.text;
  if (a.t === "list" && b.t === "list") return a.v.length === b.v.length && a.v.every((x, i) => same(x, b.v[i]));
}
/** Which of two values comes first: less than 0 for `a`. Lists go item by item, and the shorter one comes first when the other goes on. */
export function order(a: Value, b: Value): number | undefined {
  if (a.t === "int" && b.t === "int") return a.v - b.v;
  const both = pair(a, b);
  if (both) return both[0] - both[1];
  if (a.t === "string" && b.t === "string") return a.v < b.v ? -1 : a.v > b.v ? 1 : 0;
  if (a.t !== "list" || b.t !== "list") return;
  for (let i = 0; i < a.v.length && i < b.v.length; i++) { const d = order(a.v[i], b.v[i]); if (d !== 0) return d; }
  return a.v.length - b.v.length;
}
/** A finite result of the same kind as `like`. */
const amount = (like: Value, v: number): Value => (like.t === "unit" ? { ...like, v } : { t: "float", v });
const whole = (v: number, exact: boolean): Value => { if (exact && !Number.isSafeInteger(v)) throw new RangeError("this number is too large"); if (!Number.isFinite(v)) throw new RangeError("this number is not finite"); return exact ? int(v) : float(v); };

export function arithmetic(op: string, a: Value, b: Value): Value | undefined {
  const ints = a.t === "int" && b.t === "int";
  if (ints && (op === "+" || op === "-")) return whole(op === "+" ? a.v + b.v : a.v - b.v, true);
  const x = plain(a), y = plain(b);
  if ((op === "/" || op === "%") && y === 0) throw new RangeError("this divides by 0");
  if (x !== undefined && y !== undefined) return op === "+" ? whole(x + y, ints) : op === "-" ? whole(x - y, ints) : op === "*" ? whole(x * y, ints) : op === "/" ? whole(x / y, false) : whole(x % y, ints);
  if (op === "+" || op === "-") {
    const sign = op === "+" ? 1 : -1;
    if (a.t === "unit" && b.t === "unit" && a.unit === b.unit) return amount(a, a.v + sign * b.v);
    if ((a.t === "beats" && b.t === "beats") || (a.t === "bars" && b.t === "bars")) return { t: a.t, v: sign > 0 ? a.v.plus(b.v) : a.v.minus(b.v) };
    if (a.t === "class" && b.t === "unit" && b.unit === "st") return { t: "class", v: mod(a.v + sign * b.v) };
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

export function lookup(name: string, scope: Scope): Binding | Value | undefined {
  for (let s: Scope | undefined = scope; s; s = s.up) { const found = s.names.get(name); if (found) return found; }
}
export function* visible(scope: Scope) { for (let s: Scope | undefined = scope; s; s = s.up) yield* s.names.keys(); }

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

export type No = (message: string, code?: Code) => never;
const stream = (v: Item[]): Value => ({ t: "stream", v });
/** Identity of a note that `note` made, until `map` or `flat_map` gives it back. */
export const NO_ID = new EventId("", () => []);
/** What a block of a macro gets for an item. */
export const itemValue = (i: Item): Value => (i.kind === "value" ? i.value : { t: "item", v: i });
/** Any value of a note attribute as it is kept in an event. */
const back = (v: unknown): Value => v === undefined || v === null ? NULL : typeof v === "number" ? float(v) : typeof v === "boolean" ? bool(v) : typeof v === "string" ? { t: "string", v } : v as Value;

export function field(v: Value, name: string, no: No): Value {
  const unknown = (names: string[]) => no(`There is no ${name} here${hint(name, names)}`, "unknown");
  if (v.t === "window") return name === "index" ? int(v.index) : name === "items" ? stream(v.items) : name === "start" || name === "end" ? beats(v[name]) : unknown(["index", "items", "start", "end"]);
  if (v.t === "range") return name === "start" ? v.low : name === "end" ? v.high : unknown(["start", "end"]);
  if (v.t === "chord") return name === "root" || name === "bass" ? { t: "class", v: v.v[name] } : name === "pitch_class_mask" ? int(v.v.mask) : name === "symbol" ? { t: "string", v: v.v.symbol } : unknown(["root", "bass", "pitch_class_mask", "symbol"]);
  if (v.t === "record") return Object.hasOwn(v.v, name) ? v.v[name] : unknown(Object.keys(v.v));
  if (v.t !== "item") return no(`${capital(describe(v))} has no ${name}`);
  const i = v.v;
  if (name === "id") return i.id === NO_ID ? no("This note has no id yet. It gets one when map or flat_map gives it back") : { t: "id", v: i.id };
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
  if (name === "chord") return i.harmony ? { t: "chord", v: i.harmony } : NULL;
  if (name === "degree") { const { harmony: c, pitch: p } = i, tone = c && p !== undefined ? c.tones.find((t) => mod(c.root + t.semitones - p) === 0) : undefined; return tone ? int(tone.degree) : NULL; }
  if (name === "articulation") return back(i.articulation);
  if (name === "lane" || name === "voice") return back(name === "lane" ? i.lane : i.voice);
  if (name in i.attributes) return back(i.attributes[name]);
  if (["expression", "pressure", "timbre", "pan", "gate", "string", "fret", "technique"].includes(name)) return NULL;
  return unknown(["id", "time", "duration", "pitch", "velocity", "articulation", "expression", "chord", "degree", ...Object.keys(i.attributes)]);
}

export function update(i: Item, name: string, v: Value, no: No, context: Context): Item {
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
