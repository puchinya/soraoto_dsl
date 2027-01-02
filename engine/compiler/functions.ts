// The built-in functions (spec §13.1, §19.2, §19.6, §62.20).
import type * as A from "./ast.ts";
import { type Chord, toneOf } from "./events.ts";
import { type Key, random } from "./ids.ts";
import { type Ratio, ratio } from "./ratio.ts";
import { arithmetic, beats, bool, type Context, count, describe, fail, float, inBeats, int, MOST, mod, NO_ID, NULL, pair, plain, type Scope, type Value } from "./values.ts";

export const EASES: Record<string, (t: number) => number> = {
  step: (t) => (t < 1 ? 0 : 1), linear: (t) => t, ease_in: (t) => t * t, ease_out: (t) => 1 - (1 - t) ** 2, ease_in_out: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
};
export const even = (x: number) => { const low = Math.floor(x), rest = x - low; return rest > 0.5 || (rest === 0.5 && low % 2) ? low + 1 : low; };
const ROUNDS: Record<string, (x: number) => number> = { floor: Math.floor, ceil: Math.ceil, round: even, trunc: Math.trunc };
const DEGREES: Record<string, number> = { third: 3, fifth: 5, seventh: 7, ninth: 9 };
/** Parameters of the built-in functions. A `?` marks one that may be left out. */
const SIGNATURES: Record<string, string> = {
  ...Object.fromEntries(Object.keys(EASES).map((name) => [name, "t"])), ...Object.fromEntries(["root", "bass", ...Object.keys(DEGREES)].map((name) => [name, "ctx"])),
  abs: "x", min: "a b", max: "a b", clamp: "x lo hi", lerp: "a b t", float: "x", int: "x rounding?",
  rand: "seed key", rand_range: "seed key min max", rand_bool: "seed key probability", tone: "ctx n", degree: "ctx n", close: "from", open: "from",
  tones: "ctx", pitch_class: "pitch", near: "tone pitch range?", above: "tone pitch", below: "tone pitch", stack: "tones from", steps: "start end by",
  fingerings: "ctx tuning frets? span? open? gaps? bass?", note: "pitch time duration velocity? chord? string? fret?",
};
export const FUNCTIONS: Record<string, string[]> = Object.fromEntries(Object.entries(SIGNATURES).map(([name, text]) => [name, text.replaceAll("?", "").split(" ")]));
/** Whether a call may leave out a parameter. */
export const optional = (name: string, i: number) => SIGNATURES[name].split(" ")[i].endsWith("?");

/** What a random number depends on. */
function key(v: Value): Key | undefined {
  if (v.t === "bool" || v.t === "string" || v.t === "int" || v.t === "id") return v.v;
  if (v.t === "name") return v.v;
  if (v.t === "list") { const keys = v.v.map(key); return keys.includes(undefined) ? undefined : keys as Key[]; }
}

/** The pitch class of a tone. */
const classOf = (v: Value): number | undefined => (v.t === "class" ? v.v : v.t === "record" && v.name === "a tone" ? (v.v.pitch_class as { v: number }).v : undefined);
/** The lowest pitch of a class that is not below `from`. */
const above = (pc: number, from: number) => { const low = Math.ceil(from); return low + mod(pc - low); };

/** What a call gives to its function. */
class Given {
  name: string; values: Value[]; at: A.Call; places: A.Span[]; scope: Scope; context: Context;
  constructor(name: string, values: Value[], at: A.Call, places: A.Span[], scope: Scope, context: Context) { this.name = name; this.values = values; this.at = at; this.places = places; this.scope = scope; this.context = context; }
  wrong(i: number, message: string): never { return fail(this.scope, this.places[i] ?? this.at, "range", message); }
  no(i: number, need: string): never { return fail(this.scope, this.places[i] ?? this.at, "type", `${this.name} needs ${need}, not ${describe(this.values[i])}`); }
  /** Whether something was written for it, and not `null`. */
  has(i: number) { const v = this.values[i]; return !!v && v.t !== "null"; }
  num(i: number) { return plain(this.values[i]) ?? this.no(i, "a number"); }
  share(i: number) { const n = this.num(i); return n >= 0 && n <= 1 ? n : this.wrong(i, `${this.name} needs a number from 0 to 1`); }
  whole(i: number) { const v = this.values[i]; return v.t === "int" ? v.v : this.no(i, "a whole number"); }
  flag(i: number, other: boolean) { const v = this.values[i]; return !v ? other : v.t === "bool" ? v.v : this.no(i, "true or false"); }
  less(i: number, k: number) { const both = pair(this.values[i], this.values[k]); return both ? both[0] <= both[1] : this.no(k, `the same kind of value as ${FUNCTIONS[this.name][i]}`); }
  pitch(i: number, v = this.values[i]) { return v.t === "pitch" ? v.v : this.no(i, "a pitch like c4"); }
  tone(i: number, v = this.values[i]) { return classOf(v) ?? this.no(i, "a tone or a pitch class"); }
  list(i: number) { const v = this.values[i]; return v.t === "list" ? v.v : this.no(i, "a list"); }
  length(i: number) { return inBeats(this.values[i], this.context) ?? this.no(i, "a length like 1/8"); }
  chord(i = 0): Chord { const v = this.values[i]; return v.t === "chord" ? v.v : v.t === "item" && v.v.kind === "chord" ? v.v.chord : this.no(i, "a chord"); }
  random() { return random(this.whole(0), key(this.values[1]) ?? this.no(1, "a text, a whole number, an ID or a list of them")); }
  between(low: Value, high: Value, t: number): Value {
    const span = arithmetic("-", high, low);
    if (!span) return this.no(1, `the same kind of value as ${FUNCTIONS[this.name][0]}`);
    return arithmetic("+", low, span.t === "int" ? float(span.v * t) : arithmetic("*", span, float(t))!)!;
  }
}

/** Runs a built-in function. `places` says where each value was written. */
export function invoke(name: string, values: Value[], at: A.Call, places: A.Span[], scope: Scope, context: Context): Value {
  const g = new Given(name, values, at, places, scope, context);
  if (Object.hasOwn(EASES, name)) return float(EASES[name](g.share(0)));
  if (Object.hasOwn(DEGREES, name)) { const c = g.chord(), tone = toneOf(c, DEGREES[name]); return typeof tone === "string" ? fail(scope, at, "chord", tone) : { t: "class", v: mod(c.root + tone) }; }
  switch (name) {
    case "root": case "bass": return { t: "class", v: g.chord()[name] };
    case "tone": { const c = g.chord(), tone = c.tones[g.whole(1) - 1]; return tone ? { t: "class", v: mod(c.root + tone.semitones) } : g.wrong(1, `${c.symbol} has ${c.tones.length} tones`); }
    case "degree": {
      const k = context.place?.key;
      if (!k) return fail(scope, at, "chord", "degree needs the key of the song");
      const scale = [...Array(12).keys()].filter((i) => k.mask >> i & 1), step = scale[g.whole(1) - 1];
      return step === undefined ? g.wrong(1, `${k.name} has ${scale.length} degrees`) : { t: "class", v: (k.tonic + step) % 12 };
    }
    case "abs": { const v = values[0]; return !pair(v, v) || v.t === "pitch" || v.t === "class" ? g.no(0, "a number") : v.t === "beats" || v.t === "bars" ? { t: v.t, v: v.v.n < 0 ? ratio(-v.v.n, v.v.d) : v.v } : { ...v, v: Math.abs((v as { v: number }).v) } as Value; }
    case "min": return g.less(0, 1) ? values[0] : values[1];
    case "max": return g.less(0, 1) ? values[1] : values[0];
    case "clamp": if (!g.less(1, 2)) return g.wrong(2, "clamp needs lo to be at most hi"); return g.less(0, 1) ? values[1] : g.less(0, 2) ? values[0] : values[2];
    case "lerp": return g.between(values[0], values[1], g.share(2));
    case "float": return float(g.num(0));
    case "int": { const how = values[1], f = how ? how.t === "name" && ROUNDS[how.v] || g.no(1, "floor, ceil, round or trunc") : undefined, x = g.num(0); return Number.isInteger(x) ? int(x) : f ? int(f(x)) : fail(scope, at, "arguments", "int needs rounding: floor, ceil, round or trunc"); }
    case "rand": return float(g.random());
    case "rand_range": if (!g.less(2, 3)) return g.wrong(3, "rand_range needs min to be at most max"); return g.between(values[2], values[3], g.random());
    case "rand_bool": return bool(g.random() < g.share(2));
    case "close": case "open": return { t: "voicing", open: name === "open", from: g.pitch(0) };

    case "tones": { const c = g.chord(); return { t: "list", v: c.tones.map((t): Value => ({ t: "record", name: "a tone", v: { degree: int(t.degree), alteration: int(t.alteration), semitones: { t: "unit", unit: "st", v: t.semitones }, pitch_class: { t: "class", v: mod(c.root + t.semitones) } } })) }; }
    case "pitch_class": return { t: "class", v: mod(Math.round(g.pitch(0))) };
    case "above": return { t: "pitch", v: above(g.tone(0), g.pitch(1)) };
    case "below": return { t: "pitch", v: above(g.tone(0), Math.floor(g.pitch(1)) - 11) };
    case "near": {
      const pc = g.tone(0), pitch = g.pitch(1), r = values[2];
      let p = above(pc, pitch - 6);
      if (g.has(2)) {
        if (r.t !== "range") return g.no(2, "a range like c3..c5");
        const low = g.pitch(2, r.low), high = g.pitch(2, r.high);
        if (p < low) p = above(pc, low); else while (p > high) p -= 12;
        if (p < low || p > high) return NULL;
      }
      return { t: "pitch", v: p };
    }
    case "stack": { let from = g.pitch(1); return { t: "list", v: g.list(0).map((x): Value => { const p = above(g.tone(0, x), from); from = p + 1; return { t: "pitch", v: p }; }) }; }
    case "steps": {
      const from = g.length(0), to = g.length(1), by = g.length(2), out: Value[] = [];
      if (by.n <= 0) return g.wrong(2, "by is more than 0");
      count(Math.max(0, -ratio(0).minus(to.minus(from)).over(by).floor()), at, scope, context);
      for (let t: Ratio = from; t.compare(to) < 0; t = t.plus(by)) out.push(beats(t));
      return { t: "list", v: out };
    }
    case "fingerings": {
      const tuning = g.list(1).map((p) => g.pitch(1, p)), limit = (i: number, other: number) => (values[i] ? g.whole(i) : other);
      if (tuning.some((p, i) => i && p >= tuning[i - 1])) return g.wrong(1, "tuning goes from the highest string to the lowest one");
      const found = shapes(g.chord(), tuning, limit(2, 12), limit(3, 4), g.flag(4, true), g.flag(5, true), g.flag(6, false));
      count(found?.length ?? MOST + 1, at, scope, context);
      return { t: "list", v: found!.map(shape) };
    }
    default: { // note
      const time = g.length(1), duration = g.length(2), guitar = g.has(5);
      if (duration.n < 0) return g.wrong(2, "A duration cannot be less than 0");
      if (guitar !== g.has(6)) return fail(scope, at, "arguments", "note has both string and fret, or none of them");
      if (guitar && g.whole(5) < 1) return g.wrong(5, "string is at least 1");
      if (guitar && g.whole(6) < 0) return g.wrong(6, "fret is at least 0");
      return { t: "item", v: { kind: "note", id: NO_ID, at: time, duration, pitch: g.pitch(0), velocity: values[3] ? g.share(3) : 0.8, voice: "", attributes: guitar ? { string: g.whole(5), fret: g.whole(6), technique: "normal", guitar: true } : {}, chord: 0, ...(g.has(4) && { harmony: g.chord(4) }), sources: [], made: [] } };
    }
  }
}

/** What a macro reads from a shape. */
function shape(frets: number[]): Value {
  let low = Infinity, high = 0, muted = 0, sum = 0;
  for (const f of frets) if (f < 0) muted++; else if (f) { low = Math.min(low, f); high = Math.max(high, f); sum += f; }
  return { t: "record", name: "a shape", v: { frets: { t: "list", v: frets.map((f) => (f < 0 ? NULL : int(f))) }, low: int(high && low), high: int(high), muted: int(muted), sum: int(sum) } };
}
/** Every shape of a chord on a neck (spec §19.8.11), the thinnest string first and -1 for one that does not sound, in the order of the frets. Undefined if there is no end of them. */
function shapes(c: Chord, tuning: number[], frets: number, span: number, open: boolean, gaps: boolean, bass: boolean): number[][] | undefined {
  const strings = tuning.length, out: number[][] = [], pick: number[] = [], rows = tuning.map((p) => { const row: number[] = []; for (let f = open ? 0 : 1; f <= Math.min(frets, 127); f++) if (c.mask >> mod(p + f) & 1) row.push(f); return row; });
  let need = 0, looked = 0;
  for (const t of c.tones) if (t.degree === 1 || t.degree === 3 || t.degree === 7) need |= 1 << mod(c.root + t.semitones);
  // `has` are the pitch classes so far, `sounding` the strings with one, `end` the last of them and `lowest` its class.
  const search = (low: number, high: number, has: number, sounding: number, end: number, lowest: number) => {
    const s = pick.length;
    if (++looked > MOST) return;
    if (s === strings) { if (sounding >= 3 && !(need & ~has) && (!bass || lowest === mod(c.bass))) out.push([...pick]); return; }
    if (sounding + strings - s < 3) return;
    pick.push(-1); search(low, high, has, sounding, end, lowest); pick.pop();
    if (sounding === 6 || (!gaps && sounding && end !== s - 1)) return;
    for (const f of rows[s]) {
      const a = f ? Math.min(low, f) : low, b = Math.max(high, f);
      if (b && b - a > span) { if (f > high) break; continue; }
      const pc = mod(tuning[s] + f);
      pick.push(f); search(a, b, has | 1 << pc, sounding + 1, s, pc); pick.pop();
    }
  };
  search(Infinity, 0, 0, 0, 0, -1);
  return looked > MOST ? undefined : out;
}
