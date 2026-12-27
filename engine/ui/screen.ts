// Checks a screen against what it is for, and makes the tree that a Host draws (spec §69.3 to §69.10).
import type { Span, Word } from "../compiler/ast.ts";
import { type Diagnostic, type Report, hint } from "../compiler/diagnostics.ts";
import { MOST_LEVELS, MOST_NODES, type Call, type File, type Node, type Setting, type Test, type Value, parseScreen } from "./parser.ts";

export interface Parameter { path: string; type: "bool" | "int" | "enum" | "float" | "string"; values?: readonly string[]; readOnly?: boolean; hidden?: boolean; /** Of a number, such as `seconds`. */ unit?: string }
export type CommandType = "none" | "bool" | "int" | "float" | "string" | "bytes" | "files" | "choices" | "file";
/** What the parts of a screen can be tied to. The language itself knows nothing about plugins. */
export interface Profile {
  parameter(path: string): Parameter | undefined;
  queue(name: string): boolean;
  slot(id: string): boolean;
  command(id: string): { parameters: readonly CommandType[]; result: CommandType } | undefined;
  canvas(id: string): boolean;
  preset(name: string): boolean;
  /** A picture beside the screen file. */
  picture(path: string): boolean;
}

/** A text of one language, or of every language that the screen has. */
export type Said = string | Record<string, string>;
export type Argument = { kind: "parameter" | "slot"; name: string } | { kind: "value"; value: string | number | boolean };
export type Step =
  | { kind: "set"; parameter: string; value: string | number | boolean } | { kind: "reset"; parameter: string } | { kind: "show"; state: string; value: string }
  | { kind: "import"; slot: string } | { kind: "save"; slot: string; command: string; args: Argument[] } | { kind: "copy"; command: string; args: Argument[] } | { kind: "run"; command: string; args: Argument[] } | { kind: "preset"; name: string } | { kind: "save_preset" } | { kind: "play"; pitch: number };
export type Condition =
  | { kind: "and" | "or"; of: Condition[] } | { kind: "not"; of: Condition }
  | { kind: "parameter" | "state" | "view"; name: string; compare?: string; value?: string | number | boolean } | { kind: "empty" | "missing" | "running" | "failed"; name: string };
export type Settings = Record<string, string | number | boolean | Said | Step[] | string[] | { command: string; args: Argument[] }>;
export type Part =
  | { kind: "part"; name: string; targets: string[]; settings: Settings; children: Part[] }
  | { kind: "tabs"; state: string; pages: { name: string; settings: Settings; children: Part[] }[] }
  | { kind: "when"; test: Condition; then: Part[]; else: Part[] };
export interface Screen { name: string; size: Settings; theme: Settings; languages: string[]; states: Record<string, string[]>; parts: Part[] }

type Kind = "number" | "count" | "length" | "bool" | "words" | "label" | "color" | "picture" | "parameter" | "parameters" | "queues" | "steps" | "options" | "https" | "style" | readonly string[];
const PLACED: Record<string, Kind> = { width: "length", height: "length", grow: "number", x: "length", y: "length", style: "style", hint: "words", enabled: "parameter", color: "color", size: ["small", "medium", "large"], label: "label" };
const LAYOUT: Record<string, Kind> = { ...PLACED, gap: "number", padding: "number", align: ["start", "center", "end", "stretch"], background: "color", image: "picture" }, DRAWN: Record<string, Kind> = { image: "picture", frames: "count" };
/** The settings of each part beside the common ones, and the children it may have when it is not a box for everything. */
const PARTS: Record<string, { settings: Record<string, Kind>; children?: readonly string[]; needs?: readonly string[] }> = {
  column: { settings: LAYOUT }, row: { settings: { ...LAYOUT, wrap: "bool" } }, grid: { settings: { ...LAYOUT, columns: "count" } }, group: { settings: { ...LAYOUT, title: "words" } }, layer: { settings: { ...LAYOUT, aspect: "number" } },
  button: { settings: { ...PLACED, run: "steps", look: ["plain", "pad", "spot"] }, children: [], needs: ["run", "label"] }, menu: { settings: {}, children: ["item"] }, item: { settings: { label: "words", enabled: "parameter", run: "steps" }, children: [], needs: ["label", "run"] },
  envelope: { settings: { ...PLACED, ...DRAWN, delay: "parameter", attack: "parameter", hold: "parameter", decay: "parameter", sustain: "parameter", release: "parameter" }, children: ["menu"] },
  filter_curve: { settings: PLACED, children: ["band", "menu"] }, band: { settings: { label: "words", enabled: "parameter", frequency: "parameter", gain: "parameter", q: "parameter", kind: "parameter", slope: "parameter" }, children: [], needs: ["frequency"] },
  spacer: { settings: {} }, divider: { settings: {} }, presets: { settings: { ...PLACED, save: "bool" }, children: ["menu"] },
  knob: { settings: { ...PLACED, ...DRAWN, tempo: "bool" }, children: ["menu"] }, slider: { settings: { ...PLACED, ...DRAWN, orientation: ["horizontal", "vertical"], tempo: "bool" }, children: ["menu"] }, toggle: { settings: { ...PLACED, ...DRAWN }, children: ["menu"] },
  number: { settings: { ...PLACED, tempo: "bool" }, children: ["menu"] }, text_field: { settings: PLACED, children: ["menu"] }, select: { settings: { ...PLACED, options: "options" }, children: ["menu"] }, segments: { settings: { ...PLACED, options: "options" }, children: ["menu"] },
  xy: { settings: PLACED, children: ["menu"] }, value: { settings: PLACED, children: ["menu"] }, meter: { settings: { ...PLACED, ...DRAWN, orientation: ["horizontal", "vertical"] }, children: ["menu"] },
  graph: { settings: { ...PLACED, kind: ["waveform", "spectrum", "line"] }, children: [] }, files: { settings: PLACED, children: ["menu"] }, progress: { settings: PLACED, children: [] }, canvas: { settings: { ...PLACED, params: "parameters", streams: "queues" }, children: ["menu"] },
  label: { settings: PLACED, children: [] }, note: { settings: { ...PLACED, kind: ["info", "warning", "error"] }, children: [] }, image: { settings: { ...PLACED, alt: "words" }, children: [], needs: ["alt"] }, link: { settings: { ...PLACED, to: "https" }, children: [], needs: ["to"] },
};
/** Types of the parameter that a part shows. */
const FITS: Record<string, readonly Parameter["type"][]> = { knob: ["float", "int"], slider: ["float", "int"], number: ["float", "int"], xy: ["float", "int"], toggle: ["bool"], select: ["enum", "string"], segments: ["enum", "string"], text_field: ["string"], meter: ["float", "int"] };
const THEME: Record<string, Kind> = { accent: "color", background: "color", surface: "color", text: "color", font_size: "number" }, SIZES = ["width", "height", "min_width", "min_height", "max_width", "max_height"], SIZE: Record<string, Kind> = Object.fromEntries(SIZES.map((k) => [k, "number"]));
/** Names that a command cannot have (spec §69.6, §69.9). */
export const STEPS: ReadonlySet<string> = new Set(["set", "reset", "show", "import", "save", "copy", "preset", "save_preset", "play"]);

export function readScreen(source: string, profile: Profile, name?: string): { screen?: Screen; diagnostics: Diagnostic[] } {
  const { file, diagnostics, report } = parseScreen(source, name);
  if (!file || diagnostics.length) return { diagnostics };
  const screen = new Checker(file, profile, report).screen();
  return diagnostics.length ? { diagnostics } : { screen, diagnostics };
}

type Around = { names: Map<string, string>; levels: number };

class Checker {
  file: File; profile: Profile; report: Report; count = 0; full = false;
  texts = new Map<string, Record<string, string>>(); styles = new Map<string, Setting[]>(); states = new Map<string, string[]>();
  constructor(file: File, profile: Profile, report: Report) { this.file = file; this.profile = profile; this.report = report; }
  say(code: Parameters<Report["add"]>[0], message: string, at: Span): undefined { this.report.add(code, message, at.from, at.to); }
  once<T>(map: Map<string, T>, name: Word, value: T, what: string) { if (map.has(name.text)) this.say("twice", `There is another ${what} ${name.text}`, name); else map.set(name.text, value); }

  screen(): Screen {
    const { file } = this, end = { from: file.name.from, to: file.name.to }, around: Around = { names: new Map(), levels: 0 };
    if (file.use.length !== 1) this.say(file.use.length ? "twice" : "arguments", "A screen needs one use, like use plugin", file.use[1] ?? end);
    else if (file.use[0].text !== "plugin") this.say("unknown", `There is no ${file.use[0].text}; a screen can use plugin`, file.use[0]);
    const seen = new Set<string>();
    for (const { name, at, texts } of file.languages) {
      if (seen.has(name)) this.say("twice", `There is another ${name}`, at);
      seen.add(name);
      const own = new Set<string>();
      for (const t of texts) {
        if (own.has(t.name.text)) this.say("twice", `There is another ${t.name.text}`, t.name);
        own.add(t.name.text);
        this.texts.set(t.name.text, { ...this.texts.get(t.name.text), [name]: t.value });
      }
    }
    for (const s of file.styles) this.once(this.styles, s.name, s.settings, "style");
    for (const s of file.states) { this.once(this.states, s.name, s.values.map((v) => v.text), "state"); s.values.forEach((v, i) => { if (s.values.findIndex((o) => o.text === v.text) < i) this.say("twice", `There is another ${v.text}`, v); }); }
    // A style may only have what some part takes.
    const all = Object.assign({}, ...Object.values(PARTS).map((p) => p.settings)) as Record<string, Kind>;
    for (const s of file.styles) for (const i of s.settings) if (!Object.hasOwn(all, i.name.text) || ["style", "run"].includes(i.name.text)) this.say("unknown", `A style has no ${i.name.text}`, i.name);
    return { name: file.name.text, size: this.settings(file.size, SIZE, around), theme: this.settings(file.theme, THEME, around), languages: [...seen], states: Object.fromEntries(this.states), parts: this.parts(file.nodes, around) };
  }

  parts(nodes: Node[], around: Around, allowed?: readonly string[], inside = ""): Part[] {
    if (around.levels > MOST_LEVELS) { if (nodes[0] && !this.full) { this.full = true; this.say("depth", `more than ${MOST_LEVELS} levels`, nodes[0]); } return []; }
    const inner = { ...around, levels: around.levels + 1 };
    return nodes.flatMap((n): Part[] => {
      if (this.full) return [];
      if (n.kind === "repeat") return n.values.flatMap((v) => this.parts(n.children, { ...inner, names: new Map([...around.names, [n.name.text, String(v)]]) }, allowed, inside));
      if (++this.count > MOST_NODES) { this.full = true; this.say("items", `A screen has at most ${MOST_NODES} parts`, n); return []; }
      if (n.kind === "when") return [{ kind: "when", test: this.condition(n.test, around), then: this.parts(n.then, inner, allowed, inside), else: this.parts(n.else, inner, allowed, inside) }];
      const own = n.kind === "tabs" ? "tabs" : n.name.text;
      if (allowed ? !allowed.includes(own) : own === "band" || own === "item") { this.say("place", allowed ? `${own} does not belong in ${inside}` : `${own} belongs in ${own === "band" ? "filter_curve" : "menu"}`, n.kind === "tabs" ? { from: n.from, to: n.from + 4 } : n.name); return []; }
      return [n.kind === "tabs" ? this.tabs(n, inner) : this.part(n, inner)];
    });
  }
  tabs(n: Extract<Node, { kind: "tabs" }>, around: Around): Part {
    const values = this.states.get(n.state.text), seen = new Set<string>();
    if (!values) this.say("unknown", `There is no state ${n.state.text}${hint(n.state.text, [...this.states.keys()])}`, n.state);
    for (const p of n.pages) {
      if (values && !values.includes(p.name.text)) this.say("unknown", `${n.state.text} has no ${p.name.text}${hint(p.name.text, values)}`, p.name);
      if (seen.has(p.name.text)) this.say("twice", `There is another ${p.name.text}`, p.name);
      seen.add(p.name.text);
    }
    const missing = values?.find((v) => !seen.has(v));
    if (missing) this.say("arguments", `tabs needs a page for ${missing}`, n.state);
    return { kind: "tabs", state: n.state.text, pages: n.pages.map((p) => ({ name: p.name.text, settings: this.settings(p.settings, { ...LAYOUT, title: "words" }, around), children: this.parts(p.children, around) })) };
  }
  part(n: Extract<Node, { kind: "part" }>, around: Around): Part {
    const name = n.name.text, spec = PARTS[name], settings = this.settings(n.settings, spec.settings, around);
    for (const key of spec.needs ?? []) if (!Object.hasOwn(settings, key) && !n.settings.some((s) => s.name.text === key)) this.say("arguments", `${name} needs ${key}`, n.name);
    const targets = n.targets.map((t) => {
      const text = t.kind === "text" || name === "label" || name === "note" || name === "link" ? "" : t.kind === "string" ? this.filled(t.value, t, around) : (t as { text: string }).text;
      if (["label", "note", "link"].includes(name)) { const said = this.words(t, around); if (said !== undefined) settings.text = said; return ""; }
      if (name === "image") { if (t.kind === "text") this.say("type", "image takes the path of a picture", t); else this.picture(text, t); return text; }
      if (name === "graph") { if (!this.profile.queue(text)) this.say("unknown", `There is no stream ${text}`, t); }
      else if (name === "files") { if (!this.profile.slot(text)) this.say("unknown", `There is no place for files ${text}`, t); }
      else if (name === "progress") { if (!this.profile.command(text)) this.say("unknown", `There is no command ${text}`, t); }
      else if (name === "canvas") { if (!this.profile.canvas(text)) this.say("unknown", `There is no canvas ${text}`, t); }
      else {
        const p = this.parameter(text, t), fits = FITS[name];
        if (p && fits && !fits.includes(p.type)) this.say("type", `${name} cannot show ${text}, which is ${p.type}`, t);
        if (p && settings.tempo && p.unit !== "seconds") this.say("type", `${text} is not a time, so it has no tempo`, t);
        if (p?.readOnly && name !== "value" && name !== "meter") this.say("type", `${text} can only be read; use value or meter`, t);
        if (p?.type === "string" && fits?.includes("string") && name !== "text_field" && !n.settings.some((s) => s.name.text === "options")) this.say("arguments", `${name} needs options for ${text}`, t);
      }
      return text;
    }).filter(Boolean);
    return { kind: "part", name, targets, settings, children: this.parts(n.children, around, spec.children, name) };
  }

  parameter(path: string, at: Span): Parameter | undefined {
    const p = this.profile.parameter(path);
    return !p ? this.say("unknown", `There is no ${path}`, at) : p.hidden ? this.say("unknown", `${path} is hidden`, at) : p;
  }
  picture(path: string, at: Span) {
    if (!/\.(?:png|webp)$/.test(path) || path.split("/").some((p) => !p || p === "." || p === "..") || path.includes("\\") || path.includes(":")) this.say("asset", "A picture is a PNG or WebP file beside the screen", at);
    else if (!this.profile.picture(path)) this.say("asset", `There is no picture ${path}`, at);
  }
  /** `{n}` is the value of a repeat; `{{` and `}}` are the brackets themselves. */
  filled(text: string, at: Span, { names }: Around): string {
    return text.replace(/\{\{|\}\}|\{([^{}]*)\}|[{}]/g, (all, name) => {
      if (all === "{{" || all === "}}") return all[0];
      if (name === undefined) { this.say("string", `Write ${all}${all} for the sign ${all}`, at); return ""; }
      return names.get(name) ?? (this.say("unknown", `There is no repeat with ${name}`, at), "");
    });
  }
  words(v: Value, around: Around): Said | undefined {
    if (v.kind === "string") return this.filled(v.value, v, around);
    if (v.kind !== "text") return this.say("type", "This needs a text", v);
    const said = this.texts.get(v.text);
    return said ? Object.fromEntries(Object.entries(said).map(([k, t]) => [k, this.filled(t, v, around)])) : this.say("unknown", `There is no text ${v.text}${hint(v.text, [...this.texts.keys()])}`, v);
  }
  number(v: Value): number | undefined { return v.kind === "number" && /^[+-]?[\d_.]+$/.test(v.text) ? Number(v.text.replaceAll("_", "")) : undefined; }
  plain(v: Value, around: Around): string | number | boolean | undefined { return v.kind === "string" ? this.filled(v.value, v, around) : v.kind === "constant" ? v.text === "true" : v.kind === "path" && !v.text.includes(".") ? v.text : this.number(v); }
  nameOf(v: Value, around: Around): string { return v.kind === "path" ? v.text : v.kind === "string" ? this.filled(v.value, v, around) : (this.say("type", "This needs a name", v), ""); }

  settings(items: Setting[], known: Record<string, Kind>, around: Around, style = true): Settings {
    const out: Settings = {}, seen = new Set<string>();
    for (const { name, value } of items) {
      const key = name.text;
      if (seen.has(key)) { this.say("twice", `There is another ${key}`, name); continue; }
      seen.add(key);
      if (!Object.hasOwn(known, key)) { this.say("unknown", `There is no setting ${key}${hint(key, Object.keys(known))}`, name); continue; }
      const kind = known[key];
      if (kind === "style") {
        const own = value.kind === "path" ? this.styles.get(value.text) : undefined;
        if (!own) this.say("unknown", "There is no such style", value);
        // What a part does not take, another part with the same style may.
        else if (style) for (const [k, v] of Object.entries(this.settings(own.filter((s) => Object.hasOwn(known, s.name.text)), known, around, false))) if (!Object.hasOwn(out, k) && !items.some((i) => i.name.text === k)) out[k] = v;
        continue;
      }
      const v = this.setting(key, kind, value, around);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
  setting(key: string, kind: Kind, v: Value, around: Around): Settings[string] | undefined {
    const wrong = (what: string) => this.say("type", `${key} takes ${what}`, v), n = this.number(v);
    if (typeof kind === "object") return v.kind === "path" && kind.includes(v.text) ? v.text : wrong(`one of ${kind.join(", ")}`);
    switch (kind) {
      case "number": return n !== undefined && n >= 0 && !(key === "aspect" && !n) ? n : wrong("a number");
      case "count": return n !== undefined && Number.isInteger(n) && n > 0 && n <= 1000 ? n : wrong("a whole number above 0");
      case "length": return n !== undefined && (n >= 0 || key === "x" || key === "y") ? n : v.kind === "number" && /^\d+(?:\.\d+)?%$/.test(v.text) ? v.text : wrong("a number or a part like 50%");
      case "bool": return v.kind === "constant" ? v.text === "true" : wrong("true or false");
      case "label": if (v.kind === "constant" && v.text === "false") return false; return this.words(v, around);
      case "words": return this.words(v, around);
      case "color": return v.kind === "string" && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.value) ? v.value.toLowerCase() : v.kind === "path" && ["accent", "background", "surface", "text"].includes(v.text) ? v.text : wrong('a color like "#7c5cff" or accent');
      case "picture": { if (v.kind !== "string") return wrong("the path of a picture"); const path = this.filled(v.value, v, around); this.picture(path, v); return path; }
      case "https": return v.kind === "string" && URL.canParse(v.value) && new URL(v.value).protocol === "https:" ? v.value : wrong("an address that begins with https");
      case "parameter": { const name = this.nameOf(v, around); if (!name) return; const p = this.parameter(name, v); return p && key === "enabled" && p.type !== "bool" ? wrong("a parameter that is on or off") : name; }
      case "parameters": case "queues": {
        if (v.kind !== "list") return wrong("a list of names");
        return v.items.map((i) => { const name = this.nameOf(i, around); if (name) { if (kind === "parameters") this.parameter(name, i); else if (!this.profile.queue(name)) this.say("unknown", `There is no stream ${name}`, i); } return name; });
      }
      case "options": {
        if (v.kind !== "call") return wrong("a command, like options: names()");
        const run = this.command(v, around);
        return run && this.profile.command(run.command)!.result !== "choices" ? wrong("a command that gives choices") : run;
      }
      case "steps": return (v.kind === "list" ? v.items : [v]).flatMap((i) => (i.kind === "call" ? this.step(i, around) ?? [] : (this.say("type", `${key} takes an action, like reset(gain)`, i), [])));
    }
  }

  command(c: Call, around: Around): { command: string; args: Argument[] } | undefined {
    const known = this.profile.command(c.name.text);
    if (!known) return this.say("unknown", `There is no command ${c.name.text}`, c.name);
    if (known.parameters.length !== c.args.length) return this.say("arguments", `${c.name.text} takes ${known.parameters.length} arguments, not ${c.args.length}`, c);
    const args = c.args.map((v, i): Argument | undefined => {
      const type = known.parameters[i], wrong = () => this.say("type", `${c.name.text} needs ${type} here`, v);
      if (type === "files") { const name = this.nameOf(v, around); return !name ? undefined : this.profile.slot(name) ? { kind: "slot", name } : this.say("unknown", `There is no place for files ${name}`, v); }
      if (v.kind === "path") {
        const p = this.parameter(v.text, v);
        return !p ? undefined : (p.type === "enum" ? "string" : p.type) === type || (type === "float" && p.type === "int") ? { kind: "parameter", name: v.text } : wrong();
      }
      const value = this.plain(v, around);
      return (type === "bool" && typeof value === "boolean") || (type === "string" && typeof value === "string") || (typeof value === "number" && (type === "float" || (type === "int" && Number.isInteger(value)))) ? { kind: "value", value } : wrong();
    });
    return args.includes(undefined) ? undefined : { command: c.name.text, args: args as Argument[] };
  }
  step(c: Call, around: Around): Step | undefined {
    const { args } = c, name = c.name.text, count = (n: number) => args.length === n || (this.say("arguments", `${name} takes ${n} arguments, not ${args.length}`, c), false);
    const writable = (v: Value) => { const path = this.nameOf(v, around), p = path ? this.parameter(path, v) : undefined; return p?.readOnly ? this.say("type", `${path} can only be read`, v) : p; };
    const slot = (v: Value) => { const id = this.nameOf(v, around); return id && !this.profile.slot(id) ? this.say("unknown", `There is no place for files ${id}`, v) : id || undefined; };
    switch (name) {
      case "set": {
        if (!count(2)) return;
        const p = writable(args[0]), value = this.plain(args[1], around);
        if (!p) return;
        const fits = p.type === "enum" ? p.values?.includes(String(value)) : p.type === "bool" ? typeof value === "boolean" : p.type === "string" ? args[1].kind === "string" : typeof value === "number" && (p.type === "float" || Number.isInteger(value));
        return fits ? { kind: "set", parameter: p.path, value: value! } : this.say("type", `${p.path} cannot be this`, args[1]);
      }
      case "reset": { if (!count(1)) return; const p = writable(args[0]); return p && { kind: "reset", parameter: p.path }; }
      case "show": {
        if (!count(2)) return;
        const [s, v] = args, values = s.kind === "ref" ? this.states.get(s.text) : undefined;
        if (s.kind !== "ref" || !values) return this.say("unknown", "show needs a $state of this screen", s);
        return v.kind === "path" && values.includes(v.text) ? { kind: "show", state: s.text, value: v.text } : this.say("unknown", `${s.text} is one of ${values.join(", ")}`, v);
      }
      case "import": { if (!count(1)) return; const id = slot(args[0]); return id === undefined ? undefined : { kind: "import", slot: id }; }
      case "save": {
        if (!count(2)) return;
        const id = slot(args[0]), run = args[1].kind === "call" ? this.command(args[1], around) : this.say("type", "save needs a command that gives a file", args[1]);
        if (id === undefined || !run) return;
        return this.profile.command(run.command)!.result === "file" ? { kind: "save", slot: id, ...run } : this.say("type", `${run.command} does not give a file`, args[1]);
      }
      case "copy": {
        if (!count(1)) return;
        const run = args[0].kind === "call" ? this.command(args[0], around) : this.say("type", "copy needs a command that gives a text", args[0]);
        if (!run) return;
        return this.profile.command(run.command)!.result === "string" ? { kind: "copy", ...run } : this.say("type", `${run.command} does not give a text`, args[0]);
      }
      case "preset": { if (!count(1)) return; const v = args[0]; return v.kind !== "string" ? this.say("type", "preset needs a text", v) : this.profile.preset(v.value) ? { kind: "preset", name: v.value } : this.say("unknown", `There is no preset ${v.value}`, v); }
      case "play": { if (!count(1)) return; const n = this.plain(args[0], around), pitch = typeof n === "string" && /^\d+$/.test(n) ? Number(n) : n; return typeof pitch === "number" && Number.isInteger(pitch) && pitch >= 0 && pitch <= 127 ? { kind: "play", pitch } : this.say("type", "play needs a key from 0 to 127", args[0]); }
      case "save_preset": return count(0) ? { kind: "save_preset" } : undefined;
      default: { const run = this.command(c, around); return run && { kind: "run", ...run }; }
    }
  }

  condition(t: Test, around: Around): Condition {
    const none: Condition = { kind: "view", name: "width" };
    if (t.kind === "and" || t.kind === "or") return { kind: t.kind, of: t.of.map((x) => this.condition(x, around)) };
    if (t.kind === "not") return { kind: "not", of: this.condition(t.of, around) };
    const { of, compare } = t, value = t.with && this.plain(t.with, around), size = !!compare && !["==", "!="].includes(compare), wrong = (code: "type" | "unknown" | "arguments", message: string, at: Span = t) => { this.say(code, message, at); return none; };
    if (of.kind === "call") {
      const name = of.name.text;
      if (name !== "empty" && name !== "missing" && name !== "running" && name !== "failed") return wrong("unknown", `There is no condition ${name}${hint(name, ["empty", "missing", "running", "failed"])}`, of.name);
      if (compare || of.args.length !== 1) return wrong("arguments", `${name} takes one name and is not compared`);
      const id = this.nameOf(of.args[0], around), files = name === "empty" || name === "missing";
      if (id && !(files ? this.profile.slot(id) : this.profile.command(id))) return wrong("unknown", `There is no ${files ? "place for files" : "command"} ${id}`, of.args[0]);
      return { kind: name, name: id };
    }
    if (of.kind === "ref") {
      const values = this.states.get(of.text);
      if (!values) return wrong("unknown", `There is no state ${of.text}${hint(of.text, [...this.states.keys()])}`, of);
      if (!compare || size) return wrong("type", `Compare $${of.text} with == or !=`);
      return typeof value === "string" && values.includes(value) ? { kind: "state", name: of.text, compare, value } : wrong("unknown", `${of.text} is one of ${values.join(", ")}`, t.with);
    }
    if (of.text === "view.width" || of.text === "view.height") return compare && typeof value === "number" ? { kind: "view", name: of.text.slice(5), compare, value } : wrong("type", `Compare ${of.text} with a number`);
    const p = this.parameter(of.text, of);
    if (!p) return none;
    if (!compare) return p.type === "bool" ? { kind: "parameter", name: p.path } : wrong("type", `${p.path} is not on or off; compare it with a value`);
    const numeric = p.type === "float" || p.type === "int";
    if (size && !numeric) return wrong("type", `${p.path} has no size; use == or !=`);
    return (numeric ? typeof value === "number" : p.type === "bool" ? typeof value === "boolean" : p.type === "enum" ? p.values?.includes(String(value)) : typeof value === "string") ? { kind: "parameter", name: p.path, compare, value: value! } : wrong("type", `${p.path} is never this`, t.with);
  }
}
