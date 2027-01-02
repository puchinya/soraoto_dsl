// Reads a song into its syntax tree. Hand-written recursive descent for the grammar of spec §62.7: each method reads
// the rule that its comment names. parser.test.ts holds it against that grammar.
//
// A mistake throws `failed` up to the bar, setting or block around it. That one reports it, skips to its own end and
// goes on (spec §62.15), so one mistake gives one message and the rest of the song stays.
import type * as A from "./ast.ts";
import { Report, type Diagnostic } from "./diagnostics.ts";
import { skipBlank, terminal, type Terminal } from "./lexer.ts";

export function parse(source: string, name = "song.soraoto"): { file: A.File; diagnostics: Diagnostic[] } {
  const report = new Report(name, source), file = new Parser(source, report).file();
  return { file, diagnostics: report.list };
}

/** Reads a `.soraoto.user` file (spec §70.11). */
export function parseUser(source: string, name = "song.soraoto.user"): { places: A.Place[]; report: Report } {
  const report = new Report(name, source), places = new Parser(source, report).places();
  return { places, report };
}

const failed = Symbol("syntax error");
/** Nested brackets and `else if`. More would overflow the stack of a browser. */
const DEPTH = 200;
export const NO_BARS = "A curve of a note has no |. It shares the note by :N";

/** How the tokens are called in a message. */
const NAMES: Partial<Record<Terminal, string>> = {
  STRING: "a text", NAME: "a name", KEY_NAME: "a setting", CLIP_KEY: "a setting", WORD: "a name", LANE: "a drum lane", PATH: "a name", CONTROL: "a control like sound.filter_cutoff", TARGET: "a target like Lead.gain", LYRICS_OF: "lyrics like Vocal.lyrics", REF: "a $name", NUMBER: "a number", SIGNED: "a number",
  FRACTION: "a length like 1/8", INT: "a whole number", BAR_RANGE: "a bar number", POSITION: "a position like 2.3", KEY: "a key like C.major", PITCH: "a pitch like c4", PITCH_REL: "a note", TONE: "a chord tone",
  DATA_NUMBER: "a number", CHORD: "a chord", UNIT: "a note length like @8", STRENGTH: "a strength like !0.8", DURATION: "a duration like :2", TIMES: "a repeat like *2", CELLS: "drum cells like x...", LEVEL_NAME: "a level",
};
/** Optional details. They are only named when nothing else is possible. */
const DETAILS = new Set(["DURATION", "MARK", "TIMES", "STRENGTH", "FIELD", "EASE", "COMPARE", "with", "[", "..", "->", "|>", "||", "&&", "+", "-", "*", "/", "%", "!", "<"]);

const WORD_END = /(?!\p{XID_Continue})/uy;
const TOP = /(?:title|artist|composer|genre|copyright|comment|tempo|meter|key|tuning|sample_rate|bit_depth|import|render|export|track|group|bus|master|instrument|section|arrangement|macro|let)(?!\p{XID_Continue})/uy;
/** At the start of a line, these begin something new even inside braces, because a `}` is missing. */
const WALL = /(?:track|group|bus|master|instrument|section|arrangement|macro|import|render|export)(?!\p{XID_Continue})/uy;
// Where reading can go on after a mistake.
const SETTING = /[\p{XID_Start}_][\p{XID_Continue}.]*[ \t]*:/uy;
const ENTRY = /[\p{XID_Start}_][\p{XID_Continue}.]*(?:[ \t]+\p{XID_Continue}+)?[ \t]*[{=]/uy;
const FREE = terminal.POSITION.re, NAME = terminal.NAME.re;
const PLACE = /[\p{XID_Start}_]\p{XID_Continue}*(?:\.[\p{XID_Start}_]\p{XID_Continue}*)+/uy;
const LYRIC = /["$]/y;

class Parser {
  s: string; report: Report;
  /** End of the last token. */
  p = 0;
  /** Start of the furthest token that did not fit, and what would have. */
  far = -1; wanted = new Set<string>();
  /** Where a `}` is missing: blocks end here. */
  wall = -1;
  depth = 0;
  /** Set when the brackets are too deep: nothing more is read. */
  over = false;
  mistakes = 0;
  constructor(source: string, report: Report) { this.s = source; this.report = report; }

  // Tokens ---------------------------------------------------------------------------------------------------------

  /** Start of the next token. */
  next(from = this.p) { return skipBlank(this.s, from); }
  miss(at: number, name: string): undefined {
    if (at > this.far) { this.far = at; this.wanted.clear(); }
    if (at === this.far) this.wanted.add(name);
  }
  /** Reads a token of the grammar if it is next. */
  token(name: Terminal): A.Word | undefined {
    const { re, touches } = terminal[name], from = touches ? this.p : this.next();
    re.lastIndex = from;
    if (!re.test(this.s)) return this.miss(from, name);
    this.p = re.lastIndex;
    return { text: this.s.slice(from, this.p), from, to: this.p };
  }
  /** Reads a sign or a reserved word if it is next. With `touches`, nothing may stand before it. */
  sign(text: string, touches = false): boolean {
    const from = touches ? this.p : this.next();
    if (!this.at(text, from)) { this.miss(from, text); return false; }
    this.p = from + text.length;
    return true;
  }
  at(text: string, from = this.next()) {
    if (!this.s.startsWith(text, from)) return false;
    const after = this.s[from + text.length];
    if (text === "|") return after !== ">" && after !== "|";
    if (text === "-") return after !== ">";
    if (text === "!") return after !== "=";
    return !/\w$/.test(text) || this.test(WORD_END, from + text.length);
  }
  test(re: RegExp, from: number) { re.lastIndex = from; return re.test(this.s); }
  fail(): never { throw failed; }
  need(name: Terminal) { return this.token(name) ?? this.fail(); }
  must(text: string, touches = false) { if (!this.sign(text, touches)) this.fail(); }
  /** The word that comes next, without reading it. */
  word() { const { re } = terminal.WORD; re.lastIndex = this.next(); const from = re.lastIndex; return re.test(this.s) ? this.s.slice(from, re.lastIndex) : ""; }
  /** Whether `text` follows the next word. */
  followed(text: string) { const { re } = terminal.WORD, from = this.next(); return this.test(re, from) && this.at(text, this.next(re.lastIndex)); }
  times() { const t = this.token("TIMES"); return t ? this.number(t, 1) : 1; }
  /** A whole number of a token, after `skip` characters. */
  number({ text, from, to }: A.Word, skip = 0) {
    const n = Number(text.slice(skip));
    if (Number.isSafeInteger(n)) return n;
    this.report.add("number", "this number is too large", from, to);
    return 1;
  }

  // Mistakes -------------------------------------------------------------------------------------------------------

  /** Reads one thing. On a mistake, reports it and returns undefined; the caller then skips. */
  tried<T>(read: () => T): T | undefined {
    const depth = this.depth;
    try { return read(); } catch (e) {
      if (e !== failed) throw e;
      this.depth = depth;
      this.mistakes++;
      this.complain();
    }
  }
  complain() {
    const { s } = this;
    let far = skipBlank(s, Math.max(this.far, this.p));
    // `x..q` is one word of cells with one wrong character.
    if (this.wanted.has("CELLS")) { const run = s.slice(far).match(/^[.xXgocrf]+(?=[^\s:|])/); far += run?.[0].length ?? 0; }
    this.far = far;
    const add = (code: Parameters<Report["add"]>[0], message: string, to: number) => this.report.add(code, message, far, to);
    const wanted = [...this.wanted], main = wanted.filter((w) => !DETAILS.has(w)), word = this.test(terminal.WORD.re, far) ? s.slice(far, terminal.WORD.re.lastIndex) : "";
    this.wanted.clear();
    // A missing `}` shows up here, and the block reports it.
    if (this.over || this.isWall(far) || (this.unclosed && far >= s.length)) return;
    if (s.startsWith("/*", far)) { add("comment", "this comment has no end; it needs */", far + 2); this.unclosed = true; return; }
    if (s[far] === '"' && !this.test(terminal.STRING.re, far)) return add("string", "this text has no closing \" on its line, or an unknown \\ escape", this.endOfLine(far));
    if (["tab", "strum", "component"].includes(word)) return add("reserved", `${word} is not available in this version`, far + word.length);
    if (far >= s.length) return add("unexpected", "the text ends too early", far);
    if (s[far] === ":" && /\d/.test(s[this.next(far + 1)] ?? "") && wanted.includes("|")) return add("unexpected", "a duration like :2 follows its note without a blank", far + 1);
    const list = [...new Set((main.length ? main : wanted).map((w) => NAMES[w as Terminal] ?? w))];
    const end = word ? far + word.length : far + (s.codePointAt(far)! > 0xffff ? 2 : 1);
    add("unexpected", `${s.slice(far, end)} does not fit here${list.length ? `; expected ${list.slice(0, 6).join(", ")}${list.length > 6 ? ", …" : ""}` : ""}`, end);
  }
  endOfLine(p: number) { while (p < this.s.length && !"\r\n".includes(this.s[p])) p++; return p; }
  /** Whether `p` is the first thing of its line. */
  first(p: number) { while (p > 0 && " \t".includes(this.s[p - 1])) p--; return p === 0 || this.s[p - 1] === "\n"; }
  isWall(p: number) { return (p === 0 || this.s[p - 1] === "\n") && this.depth > 0 && this.test(WALL, p); }
  /** Closing bracket of each opening one, as far as they fit together. */
  #pairs: Map<number, number> | undefined;
  pairs() {
    if (this.#pairs) return this.#pairs;
    const { s } = this, pairs = (this.#pairs = new Map<number, number>()), open: number[] = [];
    for (let p = this.next(0); p < s.length; p = this.next(p)) {
      if (open.length && s[p - 1] === "\n" && this.test(WALL, p)) open.length = 0;
      if (this.test(terminal.STRING.re, p)) { p = terminal.STRING.re.lastIndex; continue; }
      if (s.startsWith("/*", p)) break;
      if ("{[(".includes(s[p])) open.push(p);
      else if ("}])".includes(s[p])) {
        const partner = "{[("["}])".indexOf(s[p])];
        // A `}` closes what is still open inside it. Another bracket only closes its own partner.
        if (s[p] === "}") while (open.length && s[open.at(-1)!] !== partner) open.pop();
        if (open.length && s[open.at(-1)!] === partner) pairs.set(open.pop()!, p);
      }
      p++;
    }
    return pairs;
  }
  /** End of a text or of a pair of brackets that starts at `p`; else the end of one word or character. */
  jump(p: number): number {
    const { s } = this;
    if (s.startsWith("/*", p)) return s.length;
    if ("{[(".includes(s[p])) return (this.pairs().get(p) ?? p) + 1;
    for (const { re } of [terminal.STRING, terminal.WORD]) if (this.test(re, p)) return re.lastIndex;
    return p + 1;
  }
  /** Goes on after a mistake in something that began at `start`: at the end of the block, or where `stop` says so. */
  skip(start: number, stop: (p: number) => boolean, closers = "}") {
    let p = this.over ? this.s.length : this.next(start);
    for (; p < this.s.length; p = this.next(this.jump(p))) {
      if (this.isWall(p)) { this.wall = p; break; }
      if (closers.includes(this.s[p]) || (p > start && p >= this.far && stop(p))) break;
    }
    this.p = p;
    this.far = -1;
  }
  ended() { const p = this.next(); return p >= this.s.length || p === this.wall || this.s[p] === "}"; }

  /** `{ … }` with items that each contain their own mistakes. */
  block<T>(item: () => T, stop: (p: number) => boolean): { items: (T | A.Bad)[]; to: number } {
    const items: (T | A.Bad)[] = [], open = this.next();
    this.must("{");
    this.enter(open);
    while (!this.ended()) {
      const from = this.next(), found = this.tried(item);
      if (found !== undefined) items.push(found);
      else { this.skip(from, stop); if (this.p > from) items.push({ kind: "bad", from, to: this.p }); else if (!this.ended()) this.p = from + 1; }
    }
    this.close(open);
    return { items, to: this.p };
  }
  enter(from: number) {
    if (++this.depth <= DEPTH) return;
    this.report.add("depth", `more than ${DEPTH} levels of brackets`, from, from + 1);
    this.far = this.p = this.wall = this.s.length;
    this.over = this.unclosed = true;
    this.fail();
  }
  /** The `}` of a block. Only the innermost one that is missing is reported. */
  close(open: number) {
    this.depth--;
    if (this.sign("}")) return;
    this.missing(open);
  }
  missing(open: number) {
    if (!this.unclosed) this.report.add("unclosed", `this ${this.s[open]} has no ${this.s[open] === "(" ? ")" : "}"}`, open, open + 1);
    this.unclosed = true;
  }
  unclosed = false;
  settingAt = (p: number) => this.test(SETTING, p) || (this.first(p) && this.test(ENTRY, p));

  // Songs ----------------------------------------------------------------------------------------------------------

  /** file */
  file(): A.File {
    const items: A.Top[] = [];
    if (this.s.charCodeAt(0) === 0xfeff) this.p = 1;
    for (let from = this.next(); from < this.s.length; from = this.next()) {
      this.wall = this.far = -1;
      this.unclosed = false;
      this.depth = 0;
      const found = this.tried(() => this.top());
      if (found) items.push(found);
      else {
        this.skip(from, (p) => this.test(TOP, p), "");
        if (this.p === from) this.p++;
        items.push({ kind: "bad", from, to: this.p });
      }
    }
    return { kind: "file", items, from: 0, to: this.s.length };
  }

  /** top */
  top(): A.Top {
    const from = this.next(), word = this.word();
    const setting = (value: () => A.Expr): A.Top => { const name = this.need("WORD"); this.must(":"); return { kind: "song_setting", name, value: value(), from, to: this.p }; };
    switch (word) {
      case "title": case "artist": case "composer": case "genre": case "copyright": case "comment": return setting(() => this.string());
      case "meter": return setting(() => this.atom("fraction", "FRACTION"));
      case "key": return setting(() => this.atom("key", "KEY"));
      case "tempo": case "tuning": case "sample_rate": case "bit_depth": return setting(() => this.simple());
      case "let": return this.let();
      case "track": return this.track();
      case "group": return this.group();
      case "bus": case "instrument": { this.sign(word); const name = this.need("NAME"), { items, to } = this.mix(); return { kind: word, name, items, from, to }; }
      case "master": { this.sign(word); const { items, to } = this.mix(); return { kind: word, items, from, to }; }
      case "section": return this.section();
      case "arrangement": return this.arrangement();
      case "macro": return this.macro();
      case "import": {
        this.sign(word);
        if (!this.sign("plugin")) return { kind: "import", file: this.string(), from, to: this.p };
        const plugin = this.need("NAME");
        this.must("from");
        const id = this.token("PLUGIN_ID");
        if (id) return { kind: "import", plugin, file: { kind: "string", value: id.text, from: id.from, to: id.to }, byId: true, from, to: this.p };
        return { kind: "import", plugin, file: this.string(), from, to: this.p };
      }
      case "render": { this.sign(word); const name = this.need("NAME"); return { kind: "render", name, settings: this.settings(), from, to: this.p }; }
      case "export": this.sign(word); this.must("midi"); return { kind: "export", settings: this.settings(), from, to: this.p };
    }
    for (const w of ["track", "section", "arrangement", "let", "bus", "a setting of the song"]) this.miss(from, w);
    return this.fail();
  }

  // Values ---------------------------------------------------------------------------------------------------------

  string(): A.Text {
    const { text, from, to } = this.need("STRING");
    const value = text.slice(1, -1).replace(/\\(?:u\{([0-9A-Fa-f]+)\}|(.))/g, (_, hex, c) => {
      if (c) return ({ n: "\n", r: "\r", t: "\t" } as Record<string, string>)[c] ?? c;
      const code = parseInt(hex, 16);
      if (code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) return String.fromCodePoint(code);
      this.report.add("string", `\\u{${hex}} is not a character`, from, to);
      return "";
    });
    return { kind: "string", value, from, to };
  }
  atom(kind: A.Atom["kind"], name: Terminal): A.Atom { return { kind, ...this.need(name) }; }
  maybe(kind: A.Atom["kind"], name: Terminal): A.Atom | undefined { const t = this.token(name); return t && { kind, ...t }; }

  /** settings */
  settings(): A.Settings {
    const from = this.next(), { items, to } = this.block(() => this.kept() ?? this.setting(() => this.value()), this.settingAt);
    return { kind: "settings", items, from, to };
  }
  /** setting */
  setting<More = never>(read: () => A.Value | More): A.Setting<More> {
    if (this.isWall(this.next())) { this.miss(this.next(), "}"); this.fail(); }
    const name = this.need("KEY_NAME"), value = this.sign(":") ? read() : this.at("{") ? this.settings() : (this.miss(this.next(), "{"), this.fail());
    return { kind: "setting", name, value, from: name.from, to: this.p };
  }
  /** kept */
  kept(): A.State | A.Files | A.Slots | undefined {
    const from = this.next();
    if (this.sign("state")) return { kind: "state", record: this.record(), from, to: this.p };
    if (this.sign("files")) return this.fileNames(from);
    if (this.sign("slots")) {
      const { items, to } = this.block(() => { const name = this.need("WORD"); return { kind: "slot" as const, name, files: this.fileNames(this.next()), from: name.from, to: this.p }; }, this.settingAt);
      return { kind: "slots", items, from, to };
    }
  }
  /** file_names */
  fileNames(from: number): A.Files {
    const { items, to } = this.block(() => { const name = this.string(); this.must(":"); return { kind: "file" as const, name, hash: this.string(), from: name.from, to: this.p }; }, (p) => this.s[p] === '"' && this.first(p));
    return { kind: "files", items, from, to };
  }
  /** record */
  record(): A.Record {
    const from = this.next(), { items, to } = this.block(() => {
      const key = this.s[this.next()] === '"' ? this.string() : this.need("WORD");
      this.must(":");
      return { kind: "entry" as const, key, value: this.data(), from: key.from, to: this.p };
    }, this.settingAt);
    return { kind: "record", items, from, to };
  }
  /** data */
  data(): A.Data {
    const from = this.next(), c = this.s[from];
    if (c === "{") return this.record();
    if (c === '"') return this.string();
    if (c === "[") {
      const items: A.Data[] = [];
      this.must("[");
      this.enter(from);
      if (!this.sign("]")) { do items.push(this.data()); while (this.sign(",")); this.must("]"); }
      this.depth--;
      return { kind: "data_list", items, from, to: this.p };
    }
    for (const word of ["true", "false", "null"]) if (this.sign(word)) return { kind: "constant", text: word, from, to: this.p };
    if (this.sign("bytes")) { this.must("(", true); const of = this.string(); this.must(")"); return { kind: "bytes", of, from, to: this.p }; }
    return { kind: "data_number", ...this.need("DATA_NUMBER") };
  }
  /** file of a `.soraoto.user` */
  places(): A.Place[] {
    const places: A.Place[] = [];
    while (this.next() < this.s.length && !this.over) {
      const start = this.next(), found = this.tried(() => {
        PLACE.lastIndex = start;
        const text = PLACE.exec(this.s)?.[0];
        if (!text) { this.miss(start, "a place like Lead.sound"); this.fail(); }
        this.p = start + text!.length;
        const name = { text: text!, from: start, to: this.p };
        this.must(":");
        const plugin = this.need("PATH");
        this.must("{");
        const view = this.sign("view") ? this.record() : undefined, state = this.sign("state") ? this.record() : undefined;
        this.must("}");
        return { kind: "place" as const, name, plugin, ...(view && { view }), ...(state && { state }), from: start, to: this.p };
      });
      if (found) places.push(found); else { this.skip(start, (p) => this.first(p) && this.test(PLACE, p), ""); if (this.p <= start) this.p = start + 1; }
    }
    return places;
  }
  /** value */
  value(): A.Value {
    const first = this.simpleAtom();
    return first.kind === "path" && this.at("{") ? this.component(first) : this.range(first);
  }
  component(path: A.Atom): A.Component { return { kind: "component", path, settings: this.settings(), from: path.from, to: this.p }; }
  /** simple */
  simple(): A.Expr { return this.range(this.simpleAtom()); }
  range(low: A.Expr): A.Expr {
    if (!this.sign("..")) return low;
    return { kind: "range", low, high: this.simpleAtom(), from: low.from, to: this.p };
  }
  /** atom */
  simpleAtom(): A.Expr {
    const from = this.next(), c = this.s[from];
    if (c === "[") return this.list(() => this.simple());
    if (c === "(") return this.group_();
    if (c === "$") return this.ref();
    if (c === '"') return this.string();
    return this.maybe("fraction", "FRACTION") ?? this.maybe("number", "SIGNED") ?? this.named();
  }
  /** PITCH | PATH | call */
  named(): A.Expr {
    const found = this.maybe("pitch", "PITCH") ?? this.atom("path", "PATH");
    if (found.kind === "pitch" || found.text.includes(".") || this.s[this.p] !== "(") return found;
    const { text, from, to } = found;
    return { kind: "call", name: { text, from, to }, args: this.args(), from, to: this.p };
  }
  list(item: () => A.Expr): A.Expr {
    const from = this.next(), items: A.Expr[] = [];
    this.must("[");
    this.enter(from);
    if (!this.sign("]")) { do items.push(item()); while (this.sign(",")); this.must("]"); }
    this.depth--;
    return { kind: "list", items, from, to: this.p };
  }
  group_(): A.Expr {
    const from = this.next();
    this.must("(");
    this.enter(from);
    const of = this.expr();
    this.must(")");
    this.depth--;
    return { kind: "group", of, from, to: this.p };
  }
  /** ref */
  ref(): A.Ref { const { text, from } = this.need("REF"); return { kind: "ref", name: text.slice(1), ...(this.s[this.p] === "(" && { args: this.args() }), from, to: this.p }; }
  reserved(text: string): A.Atom { const from = this.next(); this.must(text); return { kind: "path", text, from, to: this.p }; }
  /** `( [args] )`, right after a name */
  args(): A.Argument[] {
    const args: A.Argument[] = [], open = this.p;
    this.must("(", true);
    this.enter(open);
    if (!this.sign(")")) {
      do {
        const from = this.next(), name = this.followed(":") ? this.token("WORD") : undefined;
        if (name) this.sign(":");
        // `align: bar`. Only here is this word a value.
        const value = name && this.at("bar") ? this.reserved("bar") : this.expr();
        args.push({ ...(name && { name }), value, from, to: this.p });
      } while (this.sign(","));
      this.must(")");
    }
    this.depth--;
    return args;
  }

  // Mixing ---------------------------------------------------------------------------------------------------------

  mix() { return this.block(() => this.mixItem(), this.settingAt); }
  /** track */
  track(): A.Track {
    const from = this.next();
    this.must("track");
    const name = this.need("NAME"), base = this.sign("=") ? this.need("NAME") : undefined, { items, to } = this.mix();
    return { kind: "track", name, ...(base && { base }), items, from, to };
  }
  /** group */
  group(): A.Group {
    const from = this.next();
    this.must("group");
    const name = this.need("NAME"), { items, to } = this.block<A.Group["items"][number]>(() => {
      const word = this.followed(":") ? "" : this.word();
      return word === "track" ? this.track() : word === "group" ? this.group() : this.mixItem();
    }, (p) => this.settingAt(p) || this.at("track", p) || this.at("group", p));
    return { kind: "group", name, items, from, to };
  }
  /** mix_item */
  mixItem(): A.MixItem {
    const from = this.next(), word = this.word();
    if (this.followed(":")) {
      if (word !== "apply") { const name = this.need("KEY_NAME"); this.sign(":"); return { kind: "setting", name, value: this.value(), from, to: this.p }; }
      this.sign(word);
      this.sign(":");
      return { kind: "apply", calls: [this.call(), ...this.stages()], from, to: this.p };
    }
    switch (word) {
      case "humanize": this.sign(word); return { kind: word, settings: this.settings(), from, to: this.p };
      case "effects": this.sign(word); return this.effects(from);
      case "audio": case "takes": return this.sound(word);
      case "send": {
        this.sign(word);
        const { items, to } = this.block((): A.Send => {
          const target = this.need("NAME");
          this.must(":");
          const amount = this.amount(), pre = !this.followed(":") && this.sign("pre");
          return { kind: "send", target, amount, pre, from: target.from, to: this.p };
        }, this.settingAt);
        return { kind: "sends", items, from, to };
      }
      case "outputs": {
        this.sign(word);
        const { items, to } = this.block((): A.Output => {
          const output = this.need("WORD");
          this.must(":");
          return { kind: "output", output, target: this.need("NAME"), from: output.from, to: this.p };
        }, this.settingAt);
        return { kind: "outputs", items, from, to };
      }
      case "duck": {
        this.sign(word);
        const { items, to } = this.block((): A.Duck => {
          const source = this.atom("path", "PATH");
          this.must(":");
          const amount = this.amount(), settings = this.at("{") ? this.settings() : undefined;
          return { kind: "duck", source, amount, ...(settings && { settings }), from: source.from, to: this.p };
        }, this.settingAt);
        return { kind: "ducks", items, from, to };
      }
      case "modulate": {
        this.sign(word);
        const { items, to } = this.block((): A.Modulation => {
          const target = this.atom("path", "CONTROL");
          this.must(":");
          return { kind: "modulation", target, amount: this.amount(), settings: this.settings(), from: target.from, to: this.p };
        }, this.settingAt);
        return { kind: "modulations", items, from, to };
      }
    }
    if (this.isWall(from)) this.miss(from, "}"); else if (this.token("KEY_NAME")) this.sign(":");
    return this.fail();
  }
  /** amount */
  amount(): A.Expr { const c = this.s[this.next()]; return c === "$" ? this.ref() : c === "(" ? this.group_() : this.atom("number", "SIGNED"); }
  /** effects */
  effects(from = this.next()): A.Effects {
    const { items, to } = this.block((): A.Component | A.Atom | A.Ref => {
      if (this.s[this.next()] === "$") return this.ref();
      const path = this.atom("path", "PATH");
      return this.at("{") ? this.component(path) : path;
    }, (p) => this.first(p) && (this.test(NAME, p) || this.s[p] === "$"));
    return { kind: "effects", items, from, to };
  }
  call(): A.Call { const name = this.need("NAME"); return { kind: "call", name, args: this.args(), from: name.from, to: this.p }; }
  /** { pipe } */
  stages() { const calls: A.Call[] = []; while (this.sign("|>")) calls.push(this.call()); return calls; }

  // Definitions ----------------------------------------------------------------------------------------------------

  /** let */
  let(): A.Let {
    const from = this.next();
    this.must("let");
    const name = this.need("NAME"), parameters = this.s[this.p] === "(" ? this.parameters() : undefined;
    this.must("=");
    const sort = this.word(), known = ["notes", "drums", "chords", "lyrics", "curve", "effects"].includes(sort) && this.sign(sort);
    return { kind: "let", name, ...(parameters && { parameters }), ...(known && { sort }), value: this.letValue(known ? sort : ""), from, to: this.p };
  }
  /** let_value, after the word that says what it is */
  letValue(sort: string): A.LetValue {
    const from = this.next();
    if (sort === "lyrics") return this.lyrics();
    if (sort === "curve") return this.curve();
    if (sort === "effects") return this.effects();
    if (sort === "chords") return { kind: "piped", of: this.chords(), stages: this.stages(), from, to: this.p };
    if (!sort && this.letBlock()) return this.body();
    if (sort || this.at("{")) return { kind: "piped", of: this.pattern(), stages: this.stages(), from, to: this.p };
    const { re } = terminal.PATH;
    if (this.test(re, from) && this.at("{", this.next(re.lastIndex))) return this.component(this.atom("path", "PATH"));
    this.miss(from, "{");
    return this.expr();
  }
  parameters(): A.Parameter[] {
    const list: A.Parameter[] = [];
    this.must("(");
    do {
      const name = this.need("REF"), type = this.sign(":") ? this.type() : undefined, value = this.sign("=") ? this.expr() : undefined;
      list.push({ name, ...(type && { type }), ...(value && { default: value }), from: name.from, to: this.p });
    } while (this.sign(","));
    this.must(")");
    return list;
  }
  /** type */
  type(): A.TypeName {
    const name = this.need("NAME");
    if (!this.sign("<")) return { name, from: name.from, to: this.p };
    this.enter(name.from);
    const of = this.type();
    this.must(">");
    this.depth--;
    return { name, of, from: name.from, to: this.p };
  }
  /** macro */
  macro(): A.Macro {
    const from = this.next();
    this.must("macro");
    const name = this.need("NAME"), parameters = this.parameters();
    this.must("->");
    return { kind: "macro", name, parameters, type: this.type(), body: this.body(true), from, to: this.p };
  }
  /** Whether a `{` with a `let` comes, which no pattern begins with. */
  letBlock() { const { p } = this, yes = this.sign("{") && this.at("let"); this.p = p; return yes; }
  /** block. A macro always needs `return`. */
  body(macro = false): A.Block {
    const from = this.next(), lets: A.Let[] = [];
    this.must("{");
    this.enter(from);
    while (this.at("let")) {
      const at = this.next();
      this.sign("let");
      const name = this.need("NAME");
      this.must("=");
      lets.push({ kind: "let", name, value: this.expr(), from: at, to: this.p });
    }
    if (!lets.length) this.miss(this.next(), "let");
    if (macro || lets.length) this.must("return");
    const result = this.expr();
    this.must("}");
    this.depth--;
    return { kind: "block", lets, result, from, to: this.p };
  }

  // Expressions, from the weakest operator to the strongest

  /** expr */
  expr(): A.Expr {
    const of = this.binary(0), stages: A.Stage[] = [];
    while (this.sign("|>")) {
      const name = this.need("NAME"), args = this.s[this.p] === "(" ? this.args() : undefined;
      let parameters: A.Word[] | undefined, body: A.Block | undefined;
      if (this.sign("|")) {
        parameters = [];
        do parameters.push(this.need("REF")); while (this.sign(","));
        this.must("|");
        body = this.body();
      }
      stages.push({ name, ...(args && { args }), ...(body && { parameters, body }), from: name.from, to: this.p });
    }
    return stages.length ? { kind: "pipe", of, stages, from: of.from, to: this.p } : of;
  }
  /** or_expr, and_expr, compare, range, sum, product */
  binary(level: number): A.Expr {
    if (level === 6) return this.unary();
    let left = this.binary(level + 1);
    const join = (op: string) => { const right = this.binary(level + 1); left = { kind: "binary", op, left, right, from: left.from, to: this.p }; };
    if (level === 2) { const op = this.token("COMPARE"); if (op) join(op.text); return left; }
    if (level === 3) return this.sign("..") ? { kind: "range", low: left, high: this.binary(4), from: left.from, to: this.p } : left;
    const signs = [["||"], ["&&"], [], [], ["+", "-"], ["*", "/", "%"]][level];
    for (;;) { const op = signs.find((s) => this.sign(s)); if (!op) return left; join(op); }
  }
  /** unary */
  unary(): A.Expr {
    const from = this.next(), op = ["-", "+", "!"].find((s) => this.sign(s));
    if (!op) return this.postfix();
    return { kind: "unary", op, of: this.postfix(), from, to: this.p };
  }
  /** postfix */
  postfix(): A.Expr {
    const from = this.next(), c = this.s[from];
    let of: A.Expr = c === "$" ? this.ref() : c === "(" ? this.group_() : this.primary();
    if (c === "$" || c === "(") for (;;) {
      const field = this.token("FIELD");
      if (field) of = { kind: "field", of, name: { text: field.text.slice(1), from: field.from + 1, to: field.to }, from, to: this.p };
      else if (this.sign("[", true)) { const at = this.expr(); this.must("]"); of = { kind: "index", of, at, from, to: this.p }; } else break;
    }
    if (!this.sign("with")) return of;
    const updates: { name: A.Word; value: A.Expr }[] = [], open = this.next();
    this.must("{");
    this.enter(open);
    while (!this.sign("}")) { const name = this.need("WORD"); this.must(":"); updates.push({ name, value: this.expr() }); this.sign(","); }
    this.depth--;
    return { kind: "with", of, updates, from, to: this.p };
  }
  /** primary */
  primary(): A.Expr {
    const from = this.next();
    if (this.s[from] === "[") return this.list(() => this.expr());
    if (this.s[from] === '"') return this.string();
    if (this.at("if")) return this.if();
    if (!this.at("match")) return this.maybe("fraction", "FRACTION") ?? this.maybe("number", "NUMBER") ?? this.named();
    this.sign("match");
    const of = this.expr(), arms: A.Arm[] = [], open = this.next();
    this.must("{");
    this.enter(open);
    do {
      const at = this.next(), any = this.sign("_") && { kind: "any" as const, text: "_", from: at, to: this.p };
      const read = (kind: "name" | "number" | "string", name: Terminal) => { const t = this.token(name); return t && { kind, ...t }; };
      const pattern = any || (read("name", "NAME") ?? read("number", "NUMBER") ?? read("string", "STRING") ?? this.fail());
      const test = this.sign("if") ? this.expr() : undefined;
      this.must("=>");
      arms.push({ pattern, ...(test && { test }), body: this.body(), from: at, to: this.p });
    } while (!this.sign("}"));
    this.depth--;
    return { kind: "match", of, arms, from, to: this.p };
  }
  /** if */
  if(): A.Expr {
    const from = this.next();
    this.must("if");
    this.enter(from);
    const test = this.expr(), then = this.body();
    this.must("else");
    const other = this.at("if") ? this.if() : (this.miss(this.next(), "if"), this.body());
    this.depth--;
    return { kind: "if", test, then, else: other, from, to: this.p };
  }

  // Sections -------------------------------------------------------------------------------------------------------

  /** section */
  section(): A.Section {
    const from = this.next();
    this.must("section");
    const name = this.need("NAME"), bars = this.token("INT"), base = !bars && this.sign("=") ? this.need("NAME") : undefined;
    const { items, to } = this.block(() => this.sectionItem(), (p) => this.settingAt(p) || (this.first(p) && this.at("let", p)));
    return { kind: "section", name, ...(bars && { bars: this.number(bars) }), ...(base && { base }), items, from, to };
  }
  /** section_item */
  sectionItem(): A.SectionItem {
    const from = this.next(), word = this.word();
    if (word === "let") return this.let();
    if (word === "chords") {
      this.sign(word);
      const value = this.sign("=") ? this.atom("path", "PATH") : this.chords();
      return { kind: "harmony", value, stages: this.stages(), from, to: this.p };
    }
    if (word === "tempo" || word === "meter") {
      const target = this.need("WORD"), value = this.sign(":") ? (word === "meter" ? this.atom("fraction", "FRACTION") : this.simple()) : word === "tempo" ? this.curve() : this.fail();
      return { kind: "automation", target, value, from, to: this.p };
    }
    const words = this.token("LYRICS_OF");
    if (words) {
      const verse = this.token("INT"), lyrics = this.lyrics();
      return { kind: "words", target: { ...words, text: words.text.slice(0, -7) }, ...(verse && { verse: this.number(verse) }), lyrics, from, to: this.p };
    }
    const target = this.token("TARGET");
    if (target) return { kind: "automation", target, value: this.sign(":") ? this.simple() : this.curve(), from, to: this.p };
    const name = this.need("NAME");
    let value: A.Pattern | A.Source;
    if (this.sign("=")) {
      const at = this.next();
      value = this.sign("chords") ? { kind: "section_chords", from: at, to: this.p } : this.atom("path", "PATH");
    } else value = this.pattern();
    return { kind: "part", name, value, stages: this.stages(), from, to: this.p };
  }
  /** arrangement */
  arrangement(): A.Arrangement {
    const from = this.next();
    this.must("arrangement");
    const { items, to } = this.block(() => {
      const name = this.need("NAME"), args = this.s[this.p] === "(" ? this.args() : undefined;
      return { kind: "play" as const, name, ...(args && { args }), times: this.times(), from: name.from, to: this.p };
    }, (p) => this.test(NAME, p));
    return { kind: "arrangement", items, from, to };
  }

  // Bars -----------------------------------------------------------------------------------------------------------

  /**
   * Bars up to the end of the block, or up to `)` when nested. `other` reads what may stand between bars. A `tail` may
   * follow the last bar line.
   */
  bars<T, O>(out: (A.Bar<T> | A.Repeat<T> | A.Tail<T> | O)[], item: () => T | undefined, { nested = false, tail = true, other, until }: { nested?: boolean; tail?: boolean; other?: () => O | undefined; until?: () => boolean }) {
    while (!this.ended() && !(nested && this.at(")")) && !until?.()) {
      const from = this.next(), found = this.tried((): A.Bar<T> | A.Repeat<T> | A.Tail<T> | O => {
        const another = other?.();
        if (another) return another;
        if (this.sign("(")) {
          this.enter(from);
          const bars: (A.Bar<T> | A.Repeat<T>)[] = [];
          this.bars<T, never>(bars as (A.Bar<T> | A.Repeat<T> | A.Tail<T>)[], item, { nested: true, tail: false });
          if (!bars.length) this.fail();
          this.depth--;
          if (!this.sign(")")) { this.missing(from); return { kind: "repeat", bars, times: 1, from, to: this.p }; }
          const times = this.token("TIMES");
          if (!times) this.complain();
          return { kind: "repeat", bars, times: times ? this.number(times, 1) : 1, from, to: this.p };
        }
        if (this.sign("%")) { const again = this.times(); this.must("|"); return { kind: "bar", items: [], again, from, to: this.p }; }
        const items: T[] = [];
        for (let i = item(); i !== undefined; i = item()) items.push(i);
        if (items.length && this.sign("|")) return { kind: "bar", items, from, to: this.p };
        if (items.length && tail && this.at("}")) return { kind: "tail", items, from, to: this.p };
        this.miss(this.next(), "|");
        return this.fail();
      });
      if (found) { out.push(found); continue; }
      this.skip(from, (p) => this.at("|", p), nested ? "})" : "}");
      if (this.s[this.p] === "|" && this.p !== this.wall) this.p++;
      else if (this.p === from && !this.ended()) this.p++;
      out.push({ kind: "bar", items: [], bad: true, from, to: this.p });
    }
  }
  /** `~:2` and `_:2` */
  hold(rest: boolean): A.Hold | undefined {
    const from = this.next(), kind = rest && this.sign("_") ? "rest" : this.sign("~") ? "tie" : undefined;
    if (!kind) return;
    const duration = this.token("DURATION");
    return { kind, ...(duration && { duration }), from, to: this.p };
  }
  unit(): A.Unit | undefined { const t = this.token("UNIT"); return t && { kind: "unit", ...t }; }

  /** pattern */
  pattern(): A.Pattern {
    const from = this.next(), items: A.PatternItem[] = [];
    this.must("{");
    this.enter(from);
    let head = false, lanes = false;
    const commons = () => {
      while (!this.ended()) {
        const at = this.next(), start = this.mistakes, found = this.tried(() => this.common());
        if (found) items.push(found);
        else if (this.mistakes === start) return;
        else { this.skip(at, (p) => this.first(p) || this.at("|", p)); items.push({ kind: "bad", from: at, to: this.p }); if (this.at("|") && !this.ended()) this.p = this.next() + 1; }
      }
    };
    const strength = (): A.Strength | undefined => { const t = this.token("STRENGTH"); return t && { kind: "strength", ...t }; };
    commons();
    for (let t = this.unit() ?? strength(); t; t = this.unit() ?? strength()) { head = true; items.push(t); }
    if (head) commons();
    if (this.s[this.next()] === "$") {
      const at = this.p, first = this.tried(() => this.ref());
      if (first && this.laneNext()) { items.push(first); lanes = true; } else if (first) this.p = at;
    }
    if (lanes || this.laneNext()) {
      lanes = true;
      while (!this.ended()) {
        const at = this.next(), found = this.tried(() => this.common() ?? this.lane());
        if (found) items.push(found);
        else { this.skip(at, (p) => this.first(p) || this.at("|", p)); if (this.at("|") && !this.ended()) this.p = this.next() + 1; items.push({ kind: "bad", from: at, to: this.p }); if (this.p === at && !this.ended()) this.p++; }
      }
    } else {
      // The length for the whole pattern stands before its first bar, so that bar cannot begin with another one.
      const start = this.next();
      this.bars<A.NoteItem, A.Common>(items as (A.Bar<A.NoteItem> | A.Repeat<A.NoteItem> | A.Tail<A.NoteItem> | A.Common)[], () => this.note() ?? (this.next() === start ? undefined : this.unit()), { other: () => this.common() });
    }
    this.close(from);
    return { kind: "pattern", items, lanes, from, to: this.p };
  }
  /** Whether a drum lane is next. `root:2` is a note. */
  laneNext() {
    const { re } = terminal.LANE;
    if (!this.test(re, this.next())) return false;
    const colon = this.next(re.lastIndex);
    return this.s[colon] === ":" && !(colon === re.lastIndex && /\d/.test(this.s[colon + 1] ?? ""));
  }
  /** common, or undefined when nothing of it is next */
  common(): A.Common | undefined {
    const from = this.next(), word = this.word();
    switch (word) {
      case "loop": case "pickup": this.sign(word); return { kind: word, pattern: this.pattern(), from, to: this.p };
      case "bar": {
        this.sign(word);
        const range = this.need("BAR_RANGE"), [first, last = first] = range.text.split("..").map((text) => this.number({ ...range, text }));
        return { kind: "at", first, last, pattern: this.pattern(), from, to: this.p };
      }
      case "voice": { this.sign(word); const name = this.need("NAME"); return { kind: "voice", name, pattern: this.pattern(), from, to: this.p }; }
      case "voicing": {
        this.sign(word);
        this.must(":");
        const low = this.beforeBars(), value: A.Expr = this.sign("..") ? { kind: "range", low, high: this.beforeBars(), from: low.from, to: this.p } : low;
        return { kind: "voicing", value, from, to: this.p };
      }
      case "free": {
        this.sign(word);
        const { items, to } = this.block((): A.FreeNote => {
          const at = this.atom("position", "POSITION"), pitch = this.token("PITCH"), sound = pitch ? { kind: "pitch" as const, ...pitch } : this.stack() ?? { kind: "lane" as const, ...this.need("LANE") };
          const length = this.atom("fraction", "FRACTION"), strength = this.token("STRENGTH"), attributes = this.attributes();
          return { kind: "free_note", at, sound, length, ...(strength && { strength }), ...(attributes && { attributes }), from: at.from, to: this.p };
        }, (p) => this.test(FREE, p));
        return { kind: word, items, from, to };
      }
      case "audio": case "takes": return this.sound(word);
    }
  }
  /** The `audio` or `takes` of a part or of a track. */
  sound(word: "audio" | "takes"): A.Audio | A.Takes {
    const from = this.next();
    this.sign(word);
    if (word === "audio") return { kind: word, ...this.clips(), from };
    const { items, to } = this.block((): Exclude<A.Takes["items"][number], A.Bad> => {
      const from = this.next();
      if (this.sign("take")) return { kind: "take", name: this.need("NAME"), ...this.clips(), from };
      if (this.sign("crossfade")) { this.must(":"); return { kind: "crossfade", value: this.simple(), from, to: this.p }; }
      this.must("comp");
      return { kind: "comp", ...this.block((): A.CompRow => {
        const at = this.atom("position", "POSITION"), none = this.next(), take = this.sign("_") ? { text: "_", from: none, to: this.p } : this.need("NAME");
        return { kind: "row", at, take, from: at.from, to: this.p };
      }, (p) => this.test(FREE, p)), from };
    }, (p) => this.first(p) && ["take", "comp", "crossfade"].some((w) => this.at(w, p)));
    return { kind: word, items, from, to };
  }
  /** The block of `audio` and of a take. */
  clips() {
    return this.block((): A.Clip => {
      const at = this.atom("position", "POSITION"), file = this.string(), settings = this.at("{") ? this.clipSettings() : undefined;
      return { kind: "clip", at, file, ...(settings && { settings }), from: at.from, to: this.p };
    }, (p) => this.test(FREE, p));
  }
  /** clip_settings */
  clipSettings(): A.Settings<A.Warp> {
    const from = this.next(), { items, to } = this.block(() => this.kept() ?? this.warp() ?? this.setting(() => this.value()), this.settingAt);
    return { kind: "settings", items, from, to };
  }
  /** warp */
  warp(): A.Setting<A.Warp> | undefined {
    const from = this.next();
    if (!/^warp(?![\w-]|\s*:)/.test(this.s.slice(from, from + 40))) return;
    const name = this.need("KEY_NAME");
    if (!this.at("{")) { this.miss(this.next(), "{"); this.fail(); }
    const at = this.next(), { items, to } = this.block((): A.WarpMarker => {
      const source = this.simple();
      this.must(":");
      return { kind: "marker", source, target: this.simple(), from: source.from, to: this.p };
    }, (p) => /[\d$]/.test(this.s[p]));
    return { kind: "setting", name, value: { kind: "warp", items, from: at, to }, from: name.from, to: this.p };
  }
  /** An atom before bars. `open(c4 |)*2` is a name and a repeat, so arguments that cannot be read are not a mistake yet. */
  beforeBars(): A.Expr {
    const at = this.next(), { depth } = this;
    try { return this.simpleAtom(); } catch (e) {
      const name = this.s[at] === "$" ? terminal.REF.re : terminal.PATH.re;
      if (e !== failed || this.over || !this.test(name, at) || this.s[name.lastIndex] !== "(") throw e;
      this.depth = depth;
      this.p = at;
      if (this.s[at] !== "$") return this.atom("path", "PATH");
      const { text, from, to } = this.need("REF");
      return { kind: "ref", name: text.slice(1), from, to };
    }
  }
  /** element */
  note(): A.NoteItem | undefined {
    const from = this.next(), hold = this.hold(true);
    if (hold) return hold;
    const named = (kind: "pitch" | "tone", name: Terminal) => { const t = this.token(name); return t && { kind, ...t }; };
    const sound = (this.s[from] === "$" ? this.ref() : undefined) ?? (named("pitch", "PITCH_REL") as A.Pitch | undefined) ?? (named("tone", "TONE") as A.Word & { kind: "tone" } | undefined)
      ?? (this.sign("chord") ? { kind: "chord" as const, text: "chord", from, to: this.p } : undefined) ?? this.stack();
    if (!sound) return;
    const duration = this.token("DURATION"), mark = this.token("MARK"), strength = this.s[this.p] === "!" ? this.token("STRENGTH") : undefined, attributes = this.attributes();
    return { kind: "note", sound, ...(duration && { duration }), ...(mark && { mark }), ...(strength && { strength }), ...(attributes && { attributes }), times: this.times(), from, to: this.p };
  }
  /** `{ … }` right after a note */
  attributes(): A.Attributes | undefined {
    if (this.s[this.p] !== "{") return;
    const from = this.next(), { items, to } = this.block(() => this.kept() ?? this.setting<A.Curve>(() => (this.sign("curve") ? this.noteCurve() : this.value())), this.settingAt);
    return { kind: "settings", items, from, to };
  }
  /** stack */
  stack(): A.Stack | undefined {
    const from = this.next(), pitches: A.Pitch[] = [];
    if (!this.sign("[")) return;
    do pitches.push({ kind: "pitch", ...this.need("PITCH_REL") }); while (!this.sign("]"));
    return { kind: "stack", pitches, from, to: this.p };
  }
  /** lane */
  lane(): A.Lane {
    const name = this.need("LANE"), bars: A.Lane["bars"] = [];
    this.must(":");
    const cells = (): A.Cells | undefined => {
      const t = this.token("CELLS");
      return t && { kind: "cells", ...t };
    };
    const rest = (): A.Cells | undefined => { const from = this.next(); return this.sign("_") ? { kind: "rest", from, to: this.p } : undefined; };
    let count = 0, resting = false;
    this.bars<A.Cells, never>(bars as (A.Bar<A.Cells> | A.Repeat<A.Cells> | A.Tail<A.Cells>)[], () => {
      // A rest fills its bar alone.
      const found = (count && resting ? undefined : cells()) ?? (count ? undefined : rest());
      count = found ? count + 1 : 0;
      resting = found?.kind === "rest";
      return found;
    }, { tail: false, until: () => { count = 0; return bars.length > 0 && (this.laneNext() || ["loop", "bar", "pickup", "voice", "voicing", "free", "audio", "takes"].includes(this.word())); } });
    if (!bars.length) this.fail();
    return { kind: "lane", name, bars, from: name.from, to: this.p };
  }

  /** chords */
  chords(): A.Chords {
    const from = this.next(), items: A.Chords["items"] = [];
    this.must("{");
    this.enter(from);
    this.bars<A.ChordItem, Exclude<A.Chords["items"][number], { kind: "bar" | "repeat" | "tail" }>>(items, () => {
      const hold = this.hold(false);
      if (hold) return hold;
      const at = this.next(), symbol = this.token("CHORD"), ref = !symbol && this.s[at] === "$" ? this.ref() : undefined;
      if (!symbol && !ref) return;
      const duration = this.token("DURATION");
      return { ...(symbol ? { kind: "symbol" as const, ...symbol } : ref!), ...(duration && { duration }), from: at, to: this.p };
    }, { other: () => { const at = this.next(); return this.sign("loop") ? { kind: "loop", chords: this.chords(), from: at, to: this.p } : undefined; } });
    this.close(from);
    return { kind: "chords", items, from, to: this.p };
  }
  /** curve */
  curve(): A.Curve {
    const from = this.next(), items: A.Curve["items"] = [];
    this.must("{");
    this.enter(from);
    const level = (): A.Expr | undefined => (this.s[this.next()] === "$" ? this.ref() : this.maybe("number", "SIGNED") ?? this.maybe("path", "LEVEL_NAME"));
    this.bars<A.CurveItem, never>(items, () => {
      const other = this.unit() ?? this.hold(false);
      if (other) return other;
      const value = level();
      if (!value) return;
      const goal = this.sign("->") ? level() ?? this.fail() : undefined, duration = this.token("DURATION"), ease = this.token("EASE");
      return { kind: "point", level: value, ...(goal && { goal }), ...(duration && { duration }), ...(ease && { ease }), from: value.from, to: this.p };
    }, {});
    this.close(from);
    return { kind: "curve", items, from, to: this.p };
  }
  /** The curve of one note has no bars. */
  noteCurve(): A.Curve {
    const curve = this.curve(), bar = curve.items.find((i) => i.kind !== "tail");
    if (bar) this.report.add("place", NO_BARS, bar.from, bar.to);
    return curve;
  }
  /** lyrics */
  lyrics(): A.Lyrics {
    const from = this.next(), { items, to } = this.block((): A.Text | A.Ref | A.Setting => {
      const c = this.s[this.next()];
      this.miss(this.next(), "STRING");
      return c === '"' ? this.string() : c === "$" ? this.ref() : this.setting(() => this.value());
    }, (p) => this.settingAt(p) || this.test(LYRIC, p));
    return { kind: "lyrics", items, from, to };
  }
}
