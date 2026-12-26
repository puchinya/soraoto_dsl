// Reads a screen into its syntax tree (spec §69.2). screen.test.ts holds it against that grammar.
// A screen with a mistake is not shown at all, so the first one ends the reading.
import type { Span, Word } from "../compiler/ast.ts";
import { type Diagnostic, Report } from "../compiler/diagnostics.ts";
import { skipBlank, terminal } from "../compiler/lexer.ts";

export type Words = Span & { kind: "string"; value: string } | Word & { kind: "text" };
export type Path = Word & { kind: "path" };
export type Call = Span & { kind: "call"; name: Word; args: Value[] };
export type Value = Words | Path | Call | Word & { kind: "number" | "constant" | "ref" } | Span & { kind: "list"; items: Value[] };
export type Setting = Span & { kind: "setting"; name: Word; value: Value };
export type Test =
  | Span & { kind: "or"; of: Test[] } | Span & { kind: "and"; of: Test[] } | Span & { kind: "not"; of: Test }
  | Span & { kind: "test"; of: Path | Call | Word & { kind: "ref" }; compare?: string; with?: Value };
export type Node =
  | Span & { kind: "part"; name: Word; targets: Value[]; settings: Setting[]; children: Node[] }
  | Span & { kind: "tabs"; state: Word; pages: { name: Word; settings: Setting[]; children: Node[] }[] }
  | Span & { kind: "when"; test: Test; then: Node[]; else: Node[] }
  | Span & { kind: "repeat"; name: Word; values: (string | number)[]; children: Node[] };
export interface File {
  name: Word; use: Word[]; size: Setting[]; theme: Setting[]; styles: { name: Word; settings: Setting[] }[];
  languages: { name: string; at: Span; texts: { name: Word; value: string }[] }[]; states: { name: Word; values: Word[] }[]; nodes: Node[];
}

const BOXES = new Set("column row grid group layer button menu item envelope filter_curve band".split(" ")), LEAVES = new Set(["spacer", "divider"]);
const BOUND = new Set("knob slider toggle select segments number text_field value meter graph files progress canvas".split(" ")), SAID = new Set(["label", "note", "image", "link"]);
export const MOST_LEVELS = 32, MOST_NODES = 2000, MOST_BYTES = 256 * 1024;
const ID = /(?!(?:not|and|or|else|true|false)(?!\p{XID_Continue}))[\p{XID_Start}_]\p{XID_Continue}*/uy, TEXT = /@[\p{XID_Start}_]\p{XID_Continue}*/uy;

class Stop extends Error {}

export function parseScreen(source: string, name = "main.soraotoui"): { file?: File; diagnostics: Diagnostic[]; report: Report } {
  const report = new Report(name, source);
  if (new TextEncoder().encode(source).length > MOST_BYTES) { report.add("items", "a screen has at most 256 KiB", 0, 0); return { diagnostics: report.list, report }; }
  try { return { file: new Reader(source, report).file(), diagnostics: report.list, report }; } catch (e) { if (!(e instanceof Stop)) throw e; return { diagnostics: report.list, report }; }
}

class Reader {
  s: string; report: Report; p = 0; depth = 0;
  constructor(s: string, report: Report) { this.s = s; this.report = report; }
  next() { return skipBlank(this.s, this.p); }
  wrong(wanted: string, at = this.next()): never {
    const word = /^(?:[\p{XID_Start}_]\p{XID_Continue}*|"[^"\n]*"?|.)/u.exec(this.s.slice(at, at + 40))?.[0] ?? "";
    this.report.add("unexpected", word ? `${word} does not fit here; expected ${wanted}` : `the text ends too early; expected ${wanted}`, at, at + word.length);
    throw new Stop();
  }
  match(re: RegExp, touches = false): Word | undefined {
    const from = touches ? this.p : this.next();
    re.lastIndex = from;
    if (!re.test(this.s)) return;
    this.p = re.lastIndex;
    return { text: this.s.slice(from, this.p), from, to: this.p };
  }
  at(sign: string) { const p = this.next(); return this.s.startsWith(sign, p) && (!/\w$/.test(sign) || !/^\p{XID_Continue}/u.test(this.s.slice(p + sign.length, p + sign.length + 2))); }
  sign(sign: string) { if (!this.at(sign)) return false; this.p = this.next() + sign.length; return true; }
  must(sign: string) { if (!this.sign(sign)) this.wrong(sign); }
  id(what = "a name") { return this.match(ID) ?? this.wrong(what); }
  /** The name that comes next, without reading it, and what follows it. */
  peek() { const p = this.p, word = this.match(ID), then = this.s[this.next()]; this.p = p; return { word: word?.text ?? "", then }; }
  block(item: () => void) {
    this.must("{");
    this.enter();
    while (!this.at("}")) { if (this.next() >= this.s.length) this.wrong("}"); item(); }
    this.must("}");
    this.depth--;
  }
  enter() { if (++this.depth > MOST_LEVELS * 2) { this.report.add("depth", `more than ${MOST_LEVELS} levels`, this.p - 1, this.p); throw new Stop(); } }

  string(): Extract<Words, { kind: "string" }> {
    const w = this.match(terminal.STRING.re) ?? this.wrong("a text");
    const value = w.text.slice(1, -1).replace(/\\(?:u\{([0-9A-Fa-f]+)\}|(.))/g, (_, hex, c) => {
      if (c) return ({ n: "\n", r: "\r", t: "\t" } as Record<string, string>)[c] ?? c;
      const code = parseInt(hex, 16);
      if (code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) return String.fromCodePoint(code);
      this.report.add("string", `\\u{${hex}} is not a character`, w.from, w.to);
      return "";
    });
    return { kind: "string", value, from: w.from, to: w.to };
  }
  words(): Words | undefined { if (this.s[this.next()] === '"') return this.string(); const t = this.match(TEXT); return t && { kind: "text", ...t, text: t.text.slice(1) }; }
  path(first = this.id()): Path { let { to } = first; for (let f; (f = this.match(terminal.FIELD.re, true)); ) to = f.to; return { kind: "path", text: this.s.slice(first.from, to), from: first.from, to }; }
  list<T>(item: () => T, empty = true): T[] {
    const items: T[] = [];
    this.must("[");
    this.enter();
    if (!empty || !this.at("]")) do items.push(item()); while (this.sign(","));
    this.must("]");
    this.depth--;
    return items;
  }
  value(): Value {
    const from = this.next(), said = this.words();
    if (said) return said;
    if (this.at("[")) { const items = this.list(() => this.value()); return { kind: "list", items, from, to: this.p }; }
    for (const word of ["true", "false"]) if (this.sign(word)) return { kind: "constant", text: word, from, to: this.p };
    const ref = this.ref(), number = ref ? undefined : this.match(terminal.SIGNED.re);
    return ref ?? (number ? { kind: "number", ...number } : this.named("a value"));
  }
  ref(): Word & { kind: "ref" } | undefined { const r = this.match(terminal.REF.re); return r && { kind: "ref", ...r, text: r.text.slice(1) }; }
  /** path | call */
  named(what: string): Path | Call {
    const name = this.id(what), args: Value[] = [];
    if (this.s[this.p] !== "(") return this.path(name);
    this.p++;
    this.enter();
    if (!this.at(")")) do args.push(this.value()); while (this.sign(","));
    this.must(")");
    this.depth--;
    return { kind: "call", name, args, from: name.from, to: this.p };
  }

  file(): File {
    const list = { use: [] as Word[], size: [] as Setting[], theme: [] as Setting[], styles: [] as File["styles"], languages: [] as File["languages"], states: [] as File["states"], nodes: [] as Node[] };
    this.must("ui");
    const name = this.match(terminal.NAME.re) ?? this.wrong("a name");
    this.block(() => {
      const { word, then } = this.peek();
      if (word === "use") { this.sign(word); list.use.push(this.id()); }
      else if (word === "size" || word === "theme") { this.sign(word); list[word].push(...this.settings()); }
      else if (word === "style") { this.sign(word); list.styles.push({ name: this.id(), settings: this.settings() }); }
      else if (word === "text" && then === "{") { this.sign(word); this.block(() => this.language(list.languages)); }
      else if (word === "state") { this.sign(word); const state = this.id(); this.must(":"); list.states.push({ name: state, values: this.list(() => this.id(), false) }); }
      else list.nodes.push(this.node());
    });
    if (this.next() < this.s.length) this.wrong("the end");
    return { name, ...list };
  }
  language(all: File["languages"]) {
    const from = this.next(), name = this.s[from] === '"' ? this.string().value : this.id("a language").text, at = { from, to: this.p }, texts: File["languages"][number]["texts"] = [];
    this.block(() => { const key = this.id(); this.must(":"); texts.push({ name: key, value: this.string().value }); });
    all.push({ name, at, texts });
  }
  setting(): Setting { const name = this.id(); this.must(":"); return { kind: "setting", name, value: this.value(), from: name.from, to: this.p }; }
  settings() { const items: Setting[] = []; this.block(() => items.push(this.setting())); return items; }
  body() { const settings: Setting[] = [], children: Node[] = []; this.block(() => { if (this.peek().then === ":") settings.push(this.setting()); else children.push(this.node()); }); return { settings, children }; }
  nodes() { const nodes: Node[] = []; this.block(() => nodes.push(this.node())); return nodes; }
  target(): Value { return this.s[this.next()] === '"' ? this.string() : this.path(); }

  node(): Node {
    const from = this.next(), { word } = this.peek(), some = () => (this.at("{") ? this.body() : { settings: [], children: [] });
    const part = (targets: Value[], rest: { settings: Setting[]; children: Node[] }): Node => ({ kind: "part", name: { text: word, from, to: from + word.length }, targets, ...rest, from, to: this.p });
    if (BOXES.has(word)) { this.sign(word); return part([], this.body()); }
    if (LEAVES.has(word)) { this.sign(word); return part([], { settings: [], children: [] }); }
    if (word === "presets") { this.sign(word); return part([], some()); }
    if (BOUND.has(word)) { this.sign(word); const t = this.target(); return part([t], some()); }
    if (word === "xy") { this.sign(word); const t = [this.target(), this.target()]; return part(t, some()); }
    if (SAID.has(word)) { this.sign(word); const t = this.words() ?? this.wrong("a text"); return part([t], some()); }
    if (word === "tabs") {
      this.sign(word);
      const state = this.ref() ?? this.wrong("a $state"), pages: Extract<Node, { kind: "tabs" }>["pages"] = [];
      this.block(() => pages.push({ name: this.id(), ...this.body() }));
      return { kind: "tabs", state, pages, from, to: this.p };
    }
    if (word === "when") return this.when();
    if (word === "repeat") {
      this.sign(word);
      const name = this.id();
      this.must("in");
      let values: (string | number)[];
      if (this.at("[")) values = this.list(() => this.string().value, false);
      else {
        const whole = () => { const n = this.match(terminal.INT.re) ?? this.wrong("a whole number"); return Number(n.text); }, first = whole();
        this.must("..");
        const last = whole();
        // Counting stops above the limit, which check() reports.
        values = Array.from({ length: Math.max(0, Math.min(last - first + 1, MOST_NODES + 1)) }, (_, i) => first + i);
      }
      const children = this.nodes();
      return { kind: "repeat", name, values, children, from, to: this.p };
    }
    return this.wrong("a part of the screen", from);
  }
  when(): Node {
    const from = this.next();
    this.must("when");
    const test = this.any(), then = this.nodes(), other = !this.sign("else") ? [] : this.at("when") ? [this.nested()] : this.nodes();
    return { kind: "when", test, then, else: other, from, to: this.p };
  }
  nested() { this.enter(); const w = this.when(); this.depth--; return w; }
  any(): Test { return this.joined("or", () => this.joined("and", () => this.test())); }
  joined(kind: "or" | "and", item: () => Test): Test { const of = [item()]; while (this.sign(kind)) of.push(item()); return of.length > 1 ? { kind, of, from: of[0].from, to: this.p } as Test : of[0]; }
  test(): Test {
    const from = this.next();
    if (this.sign("not")) { this.enter(); const of = this.test(); this.depth--; return { kind: "not", of, from, to: this.p }; }
    if (this.sign("(")) { this.enter(); const of = this.any(); this.must(")"); this.depth--; return of; }
    const of = this.ref() ?? this.named("a condition"), compare = this.match(terminal.COMPARE.re)?.text;
    if (!compare) return { kind: "test", of, from, to: this.p };
    const at = this.next(), number = this.match(terminal.SIGNED.re), word = ["true", "false"].find((w) => !number && this.sign(w));
    const to: Value = number ? { kind: "number", ...number } : word ? { kind: "constant", text: word, from: at, to: this.p } : this.s[at] === '"' ? this.string() : { kind: "path", ...this.id("a value") };
    return { kind: "test", of, compare, with: to, from, to: this.p };
  }
}
