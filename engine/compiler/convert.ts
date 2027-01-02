// Turns expressions, `let` with parameters and macros into functions, and runs them (spec §18, §19.2, §62.8 to §62.14).
// A song runs the block of a macro for every note and every choice, so its tree is read only once. Each name has a fixed place in a frame.
import type * as A from "./ast.ts";
import { hint } from "./diagnostics.ts";
import { FUNCTIONS, invoke, optional } from "./functions.ts";
import type { Item } from "./events.ts";
import { STANDARD, standard } from "./library.ts";
import { LISTS, listed, operator, OPERATORS } from "./macros.ts";
import { noteLength, Ratio } from "./ratio.ts";
import { arithmetic, type Binding, bool, capital, conform, type Context, count, describe, fail, field, int, isBinding, itemValue, lookup, NULL, number, order, pitch, same, type Scope, update, type Value, visible } from "./values.ts";

/** Values by their place. A call of a macro or of a `let` has its own. */
type Frame = Value[];
type Run = (f: Frame, c: Context) => Value;
type Test = (f: Frame, c: Context) => boolean;
/** What one stage of `|>` does with what stands before it. */
type Through = (v: Value, f: Frame, c: Context) => Value;
/** Names at some place of a macro or a `let`. The ones that `slots` does not have are in `home`. */
interface Names { home: Scope; slots: Map<string, number>; /** Of the frame. */ size: { n: number } }
/** A macro or a `let` with parameters, which have the first places of its frame. */
export interface Callee { what: string; parameters: A.Parameter[]; home: Scope; size: { n: number }; defaults: (Run | undefined)[]; body: Run }

const YES = bool(true), NO = bool(false);
const top = (home: Scope): Names => ({ home, slots: new Map(), size: { n: 0 } });
const inside = (n: Names): Names => ({ ...n, slots: new Map(n.slots) });
const place = (n: Names, name: string) => { const at = n.size.n++; n.slots.set(name, at); return at; };
/** The names as a scope, for music that is laid out later. */
function scopeOf({ home, slots }: Names): (f: Frame) => Scope {
  if (!slots.size) return () => home;
  const all = [...slots];
  return (f) => ({ module: home.module, up: home, names: new Map(all.map(([name, i]) => [name, f[i]])) });
}
const constant = (v: Value): Run => () => v;
/** A value that may be a mistake is only read when something needs it. */
const once = (read: () => Value): Run => { let v: Value | undefined; return () => (v ??= read()); };

/** Works out an expression. */
export function evaluate(e: A.Value, scope: Scope, context: Context): Value { return expression(e, top(scope))([], context); }
/** `$name` or `$name(…)`. */
export const reference = (ref: A.Ref, scope: Scope, context: Context): Value => evaluate(ref, scope, context);
/** Runs one stage outside of a macro. */
export const run = (s: A.Stage | A.Call, v: Value, scope: Scope, context: Context): Value => stage(s, top(scope))(v, [], context);

/** A block has its own names. */
function block(b: A.Block, outer: Names): Run {
  if (!b.lets.length) return expression(b.result, outer);
  const n = inside(outer), lets = b.lets.map((l) => { const value = expression(l.value as A.Expr, n); return { value, at: place(n, l.name.text) }; }), result = expression(b.result, n);
  return (f, c) => { for (const { value, at } of lets) f[at] = value(f, c); return result(f, c); };
}

/** An expression whose value is true or false. */
function condition(e: A.Expr, n: Names): Test {
  const { home } = n;
  if (e.kind === "group") return condition(e.of, n);
  if (e.kind === "unary" && e.op === "!") {
    const of = expression(e.of, n);
    return (f, c) => { const v = of(f, c); return v.t === "bool" ? !v.v : fail(home, e, "type", `! needs true or false, not ${describe(v)}`); };
  }
  if (e.kind === "binary") {
    const { op } = e;
    if (op === "&&" || op === "||") { const a = condition(e.left, n), b = condition(e.right, n); return op === "&&" ? (f, c) => a(f, c) && b(f, c) : (f, c) => a(f, c) || b(f, c); }
    const a = expression(e.left, n), b = expression(e.right, n), no = (x: Value, y: Value): never => fail(home, e, "type", `${capital(describe(x))} cannot be compared with ${describe(y)}`);
    if (op === "==" || op === "!=") { const want = op === "=="; return (f, c) => { const x = a(f, c), y = b(f, c); return (same(x, y) ?? no(x, y)) === want; }; }
    const compare = (f: Frame, c: Context) => { const x = a(f, c), y = b(f, c); return order(x, y) ?? no(x, y); };
    if (op === "<") return (f, c) => compare(f, c) < 0;
    if (op === "<=") return (f, c) => compare(f, c) <= 0;
    if (op === ">") return (f, c) => compare(f, c) > 0;
    if (op === ">=") return (f, c) => compare(f, c) >= 0;
  }
  const of = expression(e, n);
  return (f, c) => { const v = of(f, c); return v.t === "bool" ? v.v : fail(home, e, "type", `This needs true or false, not ${describe(v)}`); };
}

function expression(e: A.Value, n: Names): Run {
  const { home } = n;
  switch (e.kind) {
    case "number": return constant(number(e.text));
    case "fraction": return once(() => ({ t: "beats", v: noteLength(e.text), text: e.text }));
    case "pitch": return constant({ t: "pitch", v: pitch(e.text) });
    case "string": return constant({ t: "string", v: e.value });
    case "path": return constant(named(e.text));
    case "key": case "position": return constant({ t: "name", v: e.text });
    case "component": { const scope = scopeOf(n); return (f) => ({ t: "content", v: { sort: "device", node: e, scope: scope(f), stages: [], name: e.path.text } }); }
    case "group": return expression(e.of, n);
    case "list": {
      const items = e.items.map((i) => expression(i, n));
      return (f, c) => { const v: Value[] = new Array(items.length); for (let i = 0; i < v.length; i++) v[i] = items[i](f, c); return { t: "list", v }; };
    }
    case "range": { const low = expression(e.low, n), high = expression(e.high, n); return (f, c) => ({ t: "range", low: low(f, c), high: high(f, c) }); }
    case "ref": return variable(e, n);
    case "call": return call(e, n);
    case "field": {
      const of = expression(e.of, n), { text: name } = e.name, no = (message: string, code: Parameters<typeof fail>[2] = "type") => fail(home, e.name, code, message);
      return (f, c) => field(of(f, c), name, no);
    }
    case "index": {
      const of = expression(e.of, n), at = expression(e.at, n);
      return (f, c) => {
        const list = of(f, c), i = at(f, c), items = list.t === "list" ? list.v : list.t === "stream" ? list.v : fail(home, e.of, "type", `${capital(describe(list))} has no items`);
        if (i.t !== "int") return fail(home, e.at, "type", `The number of an item is a whole number, not ${describe(i)}`);
        const item = items[i.v] ?? fail(home, e.at, "range", items.length ? `There is no item ${i.v}. The last one is ${items.length - 1}` : `There is no item ${i.v}. The list is empty`);
        return list.t === "stream" ? itemValue(item as Item) : (item as Value);
      };
    }
    case "with": {
      const of = expression(e.of, n), updates = e.updates.map(({ name, value }) => ({ name: name.text, value: expression(value, n), no: (message: string, code: Parameters<typeof fail>[2] = "type") => fail(home, value, code, message) }));
      return (f, c) => {
        const v = of(f, c);
        if (v.t !== "item") return fail(home, e.of, "type", `${capital(describe(v))} has no items to change`);
        return { t: "item", v: updates.reduce((item, u) => update(item, u.name, u.value(f, c), u.no, c), v.v) };
      };
    }
    case "unary": {
      if (e.op === "!") return truth(e, n);
      const of = expression(e.of, n), minus = e.op === "-";
      return (f, c) => {
        const v = of(f, c);
        if (v.t !== "int" && v.t !== "float" && v.t !== "unit" && v.t !== "beats" && v.t !== "bars") return fail(home, e, "type", `${e.op} needs a number, not ${describe(v)}`);
        if (!minus) return v;
        return v.t === "beats" || v.t === "bars" ? { t: v.t, v: new Ratio(-v.v.n, v.v.d) } : { ...v, v: v.v === 0 ? 0 : -v.v };
      };
    }
    case "binary": {
      const { op } = e;
      if (!/^[-+*/%]$/.test(op)) return truth(e, n);
      const a = expression(e.left, n), b = expression(e.right, n);
      return (f, c) => {
        const x = a(f, c), y = b(f, c);
        if (op === "+" && x.t === "list" && y.t === "list") { count(x.v.length + y.v.length, e, home, c); return { t: "list", v: [...x.v, ...y.v] }; }
        return arithmetic(op, x, y) ?? fail(home, e, "type", `${describe(x)} ${op} ${describe(y)} has no meaning`);
      };
    }
    case "if": { const test = condition(e.test, n), yes = block(e.then, n), no = e.else.kind === "block" ? block(e.else, n) : expression(e.else, n); return (f, c) => (test(f, c) ? yes(f, c) : no(f, c)); }
    case "match": {
      const of = expression(e.of, n), arms = e.arms.map(({ pattern: { kind, text }, test, body }) => ({
        shape: kind === "any" ? undefined : kind === "number" ? number(text) : kind === "string" ? { t: "string" as const, v: JSON.parse(text) as string } : named(text), test: test && condition(test, n), body: block(body, n),
      }));
      return (f, c) => {
        const v = of(f, c);
        for (const arm of arms) if ((!arm.shape || same(v, arm.shape)) && (!arm.test || arm.test(f, c))) return arm.body(f, c);
        return fail(home, e, "type", "No case fits this value. Add a last case with _");
      };
    }
    case "pipe": {
      const of = expression(e.of, n), stages = e.stages.map((s) => stage(s, n)), scope = scopeOf(n);
      return (f, c) => {
        const v = of(f, c);
        if (v.t !== "content") return stages.reduce<Value>((value, through) => through(value, f, c), v);
        if (!["notes", "drums", "chords"].includes(v.v.sort)) return fail(home, e.of, "type", `${capital(describe(v))} cannot go through |>`);
        const own = scope(f);
        return { t: "content", v: { ...v.v, stages: [...v.v.stages, ...e.stages.map((stage) => ({ stage, scope: own }))] } };
      };
    }
    default: return () => fail(home, e, "type", "This is not a value");
  }
}
const named = (text: string): Value => (text === "true" ? YES : text === "false" ? NO : text === "null" ? NULL : { t: "name", v: text });
const truth = (e: A.Expr, n: Names): Run => { const test = condition(e, n); return (f, c) => (test(f, c) ? YES : NO); };

/** A call of a built-in function. */
function call(e: A.Call, n: Names): Run {
  const { home } = n, { text: name } = e.name;
  if (!Object.hasOwn(FUNCTIONS, name)) return () => fail(home, e.name, "unknown", n.slots.has(name) || lookup(name, home) ? `Write $${name} for a let` : `There is no function ${name}${hint(name, Object.keys(FUNCTIONS))}`);
  const wants = FUNCTIONS[name], args: { at: number; value: Run }[] = [], places: A.Span[] = [];
  let next = 0;
  for (const arg of e.args) {
    const at = arg.name ? wants.indexOf(arg.name.text) : next++;
    if (at < 0 || at >= wants.length) return () => fail(home, arg, "arguments", arg.name ? `${name} has no ${arg.name.text}${hint(arg.name.text, wants)}` : `${name} takes ${wants.length} arguments`);
    if (places[at]) return () => fail(home, arg, "arguments", `${name} has ${wants[at]} already`);
    places[at] = arg.value;
    args.push({ at, value: expression(arg.value, n) });
  }
  const missing = wants.findIndex((_, i) => !places[i] && !optional(name, i));
  if (missing >= 0) return () => fail(home, e, "arguments", `${name} needs ${wants[missing]}`);
  return (f, c) => { const values: Value[] = []; for (const a of args) values[a.at] = a.value(f, c); return invoke(name, values, e, places, home, c); };
}

/** `$name` or `$name(…)`. */
function variable(e: A.Ref, n: Names): Run {
  const { home } = n, at = n.slots.get(e.name), found = at === undefined ? lookup(e.name, home) : undefined;
  if (at !== undefined && !e.args) return (f) => f[at];
  if (at === undefined && !found) {
    for (let s: Scope | undefined = home; s; s = s.up) if (s.shared?.has(e.name)) return () => fail(home, e, "ambiguous", `More than one imported file has $${e.name}`);
    return () => fail(home, e, "unknown", `There is no $${e.name}${hint(e.name, [...n.slots.keys(), ...visible(home)])}`);
  }
  if (!found || !isBinding(found)) return e.args ? () => fail(home, e, "arguments", `$${e.name} takes no arguments`) : constant(found as Value);
  const { let: { parameters } } = found;
  if (found.circle) { const { circle } = found; return () => { throw circle; }; }
  if (!parameters) return e.args ? () => fail(home, e, "arguments", `$${e.name} takes no arguments`) : (_, c) => (found.value ??= meaning(found.let, top(found.scope))([], c));
  if (!e.args) return () => fail(home, e, "arguments", `$${e.name} needs arguments: ${parameters.map((p) => p.name.text).join(", ")}`);
  const { args } = e;
  let enter: ReturnType<typeof entering> | undefined;
  return (f, c) => { const callee = (found.callee ??= ready(`$${e.name}`, parameters, found.scope, (inner) => meaning(found.let, inner))); return callee.body((enter ??= entering(callee, args, e, n, 0))([], f, c), c); };
}
/** What stands after the `=` of a `let`. */
function meaning({ name: { text: name }, value }: A.Let, n: Names): Run {
  const scope = scopeOf(n);
  if (value.kind === "piped") {
    const node = value.of;
    return (f) => { const own = scope(f); return { t: "content", v: { sort: node.kind === "chords" ? "chords" : node.lanes ? "drums" : "notes", node, scope: own, stages: value.stages.map((stage) => ({ stage, scope: own })), name } }; };
  }
  if (value.kind === "lyrics" || value.kind === "curve" || value.kind === "effects") return (f) => ({ t: "content", v: { sort: value.kind, node: value, scope: scope(f), stages: [], name } });
  const of = value.kind === "block" ? block(value, n) : expression(value, n);
  return (f, c) => { const v = of(f, c); return v.t === "content" ? { t: "content", v: { ...v.v, name: v.v.sort === "device" ? v.v.name : name } } : v; };
}

const nameOf = (p: A.Parameter) => p.name.text.slice(1);
function ready(what: string, parameters: A.Parameter[], home: Scope, body: (n: Names) => Run): Callee {
  const n = top(home);
  for (const p of parameters) place(n, nameOf(p));
  return { what, parameters, home, size: n.size, defaults: parameters.map((p) => p.default && expression(p.default, n)), body: body(n) };
}
/** Makes the frame of a call: the values that stand there already, the arguments, and then what was left out. */
function entering({ what, parameters, home, size, defaults }: Callee, args: A.Argument[], at: A.Span, caller: Names, given: number): (first: Value[], f: Frame, c: Context) => Frame {
  const values: { i: number; value: Run; at: A.Span }[] = [], known = new Set(Array(given).keys()), no = (at: A.Span, message: string) => () => fail(caller.home, at, "arguments", message);
  let next = given;
  for (const arg of args) {
    const i = arg.name ? parameters.findIndex((p) => nameOf(p) === arg.name!.text) : next++, p = parameters[i];
    if (!p) return no(arg, arg.name ? `${what} has no ${arg.name.text}${hint(arg.name.text, parameters.map(nameOf))}` : `${what} takes ${parameters.length - given} arguments`);
    if (known.has(i)) return no(arg, `${what} has ${nameOf(p)} already`);
    known.add(i);
    values.push({ i, value: expression(arg.value, caller), at: arg.value });
  }
  const rest = parameters.flatMap((p, i) => (known.has(i) ? [] : [{ i, p }])), missing = rest.find(({ p }) => !p.default);
  if (missing) return no(at, `${what} needs ${nameOf(missing.p)}`);
  return (first, f, c) => {
    const own: Frame = new Array(size.n);
    first.forEach((v, i) => { own[i] = v; });
    for (const { i, value, at } of values) { const v = value(f, c), { type } = parameters[i]; own[i] = type ? conform(v, type, caller.home, at, c) : v; }
    for (const { i, p } of rest) { const v = defaults[i]!(own, c); own[i] = p.type ? conform(v, p.type, home, p.default!, c) : v; }
    return own;
  };
}

/** One stage of `|>`: an operator, a standard macro or a macro of the song. */
function stage(s: A.Stage | A.Call, n: Names): Through {
  const { home } = n, { text: name } = s.name, args = s.args ?? [], body = "body" in s ? s.body : undefined, no = (at: A.Span, message: string): Through => () => fail(home, at, "arguments", message);
  let through: (v: Value & { t: "stream" }, f: Frame, c: Context) => Value, list: Through | undefined;
  if (Object.hasOwn(OPERATORS, name)) {
    const { block: takes, bare } = OPERATORS[name], names = ("parameters" in s ? s.parameters : undefined) ?? [];
    if (takes && !body && !bare) return no(s, `${name} needs a block: ${name} |$item| { … }`);
    if (!takes && body) return no(s, `${name} takes no block`);
    if (takes && names.length > takes) return no(names[takes], `The block of ${name} gets at most ${takes} values`);
    const own = inside(n), [x, y, z] = names.map((p) => place(own, p.text.slice(1))), does = body && block(body, own), values = args.map((a) => expression(a.value, n));
    const given = (f: Frame, c: Context) => ({ args: values.map((v) => v(f, c)), run: does && ((a: Value, b: Value, d: Value) => { if (x !== undefined) f[x] = a; if (y !== undefined) f[y] = b; if (z !== undefined) f[z] = d; return does(f, c); }) });
    through = (v, f, c) => operator(v.v, name, s, given(f, c), home, c);
    if (LISTS.has(name)) list = (v, f, c) => listed((v as { v: Value[] }).v, name, s, given(f, c), home, c);
  } else if (body) return no(s.name, `${name} takes no block`);
  else if (Object.hasOwn(STANDARD, name)) { const values = args.map((a) => expression(a.value, n)); through = (v, f, c) => ({ t: "stream", v: standard(name, v.v, args, values.map((value) => value(f, c)), s, home, c) }); } else {
    const found = home.module.macros.get(name);
    if (!found) return () => fail(home, s.name, "unknown", `There is no macro ${name}${hint(name, [...home.module.macros.keys(), ...Object.keys(STANDARD), ...Object.keys(OPERATORS)])}`);
    if (found.circle) { const { circle } = found; return () => { throw circle; }; }
    const { macro, module } = found, [first] = macro.parameters;
    if (!first) return no(s.name, `${name} takes no events`);
    let enter: ReturnType<typeof entering> | undefined;
    through = (v, f, c) => {
      if (first.type) conform(v, first.type, home, s, c);
      const callee = (found.callee ??= ready(name, macro.parameters, module.scope, (inner) => block(macro.body, inner)));
      return conform(callee.body((enter ??= entering(callee, args, s, n, 1))([v], f, c), c), macro.type, module.scope, macro.body.result, c);
    };
  }
  return (v, f, c) => {
    if (list && v.t === "range" && v.low.t === "int" && v.high.t === "int") v = { t: "list", v: numbers(v.low.v, v.high.v, s, home, c) };
    if (list && v.t === "list") return list(v, f, c);
    if (v.t !== "stream") return fail(home, s, "type", `${name} needs ${list ? "events or a list" : "events"}, not ${describe(v)}`);
    const made = () => { const result = through(v, f, c); if (result.t === "stream") count(result.v.length, s, home, c); return result; };
    // Only the outermost macro gives names. What it uses inside belongs to it.
    if (c.run) return made();
    c.run = { macro: name, stage: 0, next: new Map() };
    try { return made(); } finally { c.run = undefined; }
  };
}
/** The whole numbers of `low..high`, without `high`. */
function numbers(low: number, high: number, at: A.Span, scope: Scope, context: Context): Value[] {
  const n = Math.max(0, high - low);
  count(n, at, scope, context);
  return Array.from({ length: n }, (_, i) => int(low + i));
}
