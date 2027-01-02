// Modules and the names in them (spec §62.8.1 to §62.11, §62.19).
import type * as A from "./ast.ts";
import { hint, Mistake, Report } from "./diagnostics.ts";
import { parse } from "./parser.ts";
import { STANDARD } from "./library.ts";
import { FUNCTIONS } from "./functions.ts";
import { OPERATORS } from "./macros.ts";
import { type Binding, isBinding, lookup, type Module, type Scope, type Value } from "./values.ts";

export interface Program { entry: Module; file: A.File; reports: Report[]; sections: Map<string, SectionModel>; /** `let` and macros that something uses. */ used: Set<object> }

/** The bars and curves of a section, with everything that it takes over from another one. */
export interface SectionModel {
  name: string;
  node: A.Section;
  scope: Scope;
  bars?: number;
  /** The section that this one begins with. */
  base?: string;
  parts: Map<string, PartModel>;
  harmony?: Extract<A.SectionItem, { kind: "harmony" }>;
  /** `tempo`, `meter` and paths. */
  curves: Map<string, Extract<A.SectionItem, { kind: "automation" }>>;
  words: Words[];
}
export type Words = Extract<A.SectionItem, { kind: "words" }>;
type Part = Extract<A.SectionItem, { kind: "part" }>;
/** `over` replaces single bars of `node`, the last one on top. */
export interface PartModel { node: Part; over: Part[] }

/** `patterns/../bass.soraoto` next to the module `from`, or undefined outside the project. An instrument of the sound server keeps its name (spec §51.6). */
export function resolve(path: string, from: string): string | undefined {
  if (/^server:[A-Za-z0-9][\w.-]{0,149}$/.test(path)) return path;
  const parts = from.split("/").slice(0, -1);
  for (const p of path.normalize("NFC").replaceAll("\\", "/").split("/")) { if (p === "..") { if (!parts.length) return; parts.pop(); } else if (p && p !== ".") parts.push(p); }
  return path.startsWith("/") || /^[a-z]+:/i.test(path) ? undefined : parts.join("/");
}

/** What an import names, from the module `from`. `plugin:` and the ID stand for a plugin that the host looks up in its search path (spec §51.6). */
export const uriOf = (i: Extract<A.Top, { kind: "import" }>, from: string) => (i.byId ? `plugin:${i.file.value}` : resolve(i.file.value, from));

/** Reads a song and what it imports, and checks every `$name`. */
export function load(source: string, uri: string, read: ((uri: string) => string | undefined) | undefined): Program {
  const reports: Report[] = [], modules = new Map<string, { module: Module; file: A.File } | "busy">(), used = new Set<object>();

  const open = (text: string, uri: string): { module: Module; file: A.File } => {
    modules.set(uri, "busy");
    const { file, diagnostics } = parse(text, uri), report = new Report(uri, text);
    report.list.push(...diagnostics);
    reports.push(report);
    const scope = { names: new Map(), shared: new Set<string>() } as unknown as Scope, module: Module = { uri, report, scope, macros: new Map(), plugins: new Map() };
    scope.module = module;
    declare(file.items.filter((i) => i.kind === "let"), scope);
    for (const macro of file.items) {
      if (macro.kind !== "macro") continue;
      const { text: name } = macro.name;
      if (module.macros.has(name)) report.add("twice", `There is another macro ${name}`, macro.name.from, macro.name.to);
      else if (Object.hasOwn(STANDARD, name) || Object.hasOwn(FUNCTIONS, name) || Object.hasOwn(OPERATORS, name)) report.add("twice", `${name} is built in. Choose another name`, macro.name.from, macro.name.to);
      else module.macros.set(name, { macro, module });
    }
    const outer = new Map<string, Binding | Value>(), own = new Set(module.macros.keys());
    for (const i of file.items) {
      if (i.kind !== "import") continue;
      const say = (code: "asset" | "circle", message: string) => report.add(code, message, i.file.from, i.file.to), target = uriOf(i, uri);
      if (target === undefined) { say("asset", `${i.file.value} is outside the project`); continue; }
      if (i.plugin) { module.plugins.set(i.plugin.text, { uri: target, at: i }); continue; }
      let found = modules.get(target);
      if (found === "busy") { say("circle", `${i.file.value} imports this file again`); continue; }
      if (!found) {
        const text = read?.(target);
        if (text === undefined) { say("asset", `There is no file ${target}`); continue; }
        found = open(text, target);
        for (const x of found.file.items) if (!["let", "macro", "import", "bad"].includes(x.kind)) found.module.report.add("place", "An imported file has only let, macro and import", x.from, x.to);
      }
      for (const [name, b] of found.module.scope.names) { if (outer.has(name) && outer.get(name) !== b) scope.shared!.add(name); outer.set(name, b); }
      for (const [name, m] of found.module.macros) if (m.module === found.module && !own.has(name)) {
        if (module.macros.has(name) && module.macros.get(name) !== m) { say("circle", `More than one imported file has the macro ${name}`); continue; }
        module.macros.set(name, m);
      }
    }
    for (const name of scope.shared!) outer.delete(name);
    // Names of the module itself win over imported ones.
    if (outer.size) scope.up = { module, names: outer };
    const result = { module, file };
    modules.set(uri, result);
    return result;
  };
  const { module: entry, file } = open(source, uri), sections = model(file, entry);
  check([...modules.values()] as { module: Module; file: A.File }[], sections, used);
  return { entry, file, reports, sections, used };
}

/** Puts lets in a scope. The first one keeps the name. */
function declare(lets: A.Let[], scope: Scope) {
  for (const l of lets) {
    if (scope.names.has(l.name.text)) scope.module.report.add("twice", `There is another let ${l.name.text}`, l.name.from, l.name.to);
    else scope.names.set(l.name.text, { let: l, scope });
  }
}

/** Whether a part only replaces bars of the part that it is written over. */
const onlyBars = (p: A.Pattern): boolean => p.items.some((i) => i.kind === "at" || i.kind === "voice") && p.items.every((i) => i.kind === "at" || i.kind === "unit" || i.kind === "strength" || (i.kind === "voice" && onlyBars(i.pattern)));

function model(file: A.File, module: Module): Map<string, SectionModel> {
  const nodes = new Map<string, A.Section>(), models = new Map<string, SectionModel>(), busy = new Set<string>(), { report } = module;
  for (const s of file.items) if (s.kind === "section") {
    if (nodes.has(s.name.text)) report.add("twice", `There is another section ${s.name.text}`, s.name.from, s.name.to); else nodes.set(s.name.text, s);
  }
  const build = (node: A.Section): SectionModel | undefined => {
    const name = node.name.text, known = models.get(name);
    if (known) return known;
    if (busy.has(name)) return;
    busy.add(name);
    let base: SectionModel | undefined;
    if (node.base) {
      const other = nodes.get(node.base.text);
      if (!other) report.add("unknown", `There is no section ${node.base.text}${hint(node.base.text, nodes.keys())}`, node.base.from, node.base.to);
      else if (!(base = build(other))) report.add("circle", `${name} begins with itself`, node.base.from, node.base.to);
    }
    const scope: Scope = { module, up: module.scope, names: new Map() };
    declare(node.items.filter((i) => i.kind === "let"), scope);
    // Bars of the base that use one of these names get the new meaning.
    for (const [n, b] of base?.scope.names ?? []) if (!scope.names.has(n) && isBinding(b)) scope.names.set(n, { let: b.let, scope });
    const parts = new Map(base?.parts), curves = new Map(base?.curves), own = new Set<string>(), words = new Map<string, Words>();
    let harmony = base?.harmony;
    const once = (key: string, at: A.Span, what: string) => { if (own.has(key)) { report.add("twice", `${name} has ${what} already`, at.from, at.to); return false; } own.add(key); return true; };
    const verse = (w: Words) => `${w.target.text} ${w.verse ?? 1} ${w.lyrics.items.flatMap((i) => (i.kind === "setting" && i.name.text === "voice" && i.value.kind === "path" ? [i.value.text] : []))}`;
    for (const item of node.items) {
      if (item.kind === "part") {
        if (!once(`part ${item.name.text}`, item.name, `a part ${item.name.text}`)) continue;
        const before = base?.parts.get(item.name.text);
        parts.set(item.name.text, before && item.value.kind === "pattern" && onlyBars(item.value) ? { node: before.node, over: [...before.over, item] } : { node: item, over: [] });
      } else if (item.kind === "harmony") { if (once("chords", item, "chords")) harmony = item; } else if (item.kind === "automation") { if (once(item.target.text, item.target, item.target.text)) curves.set(item.target.text, item); } else if (item.kind === "words" && once(`words ${verse(item)}`, item.target, "these lyrics")) words.set(verse(item), item);
    }
    for (const w of base?.words ?? []) if (!words.has(verse(w))) words.set(verse(w), w);
    const made: SectionModel = { name, node, scope, bars: node.bars ?? (node.base && !base ? 1 : base?.bars), base: base?.name, parts, curves, words: [...words.values()], ...(harmony && { harmony }) };
    models.set(name, made);
    return made;
  };
  for (const s of nodes.values()) build(s);
  return models;
}

/** Looks at every `$name` and macro once, whether it is used or not. Marks the ones that come back to themselves. */
function check(modules: { module: Module; file: A.File }[], sections: Map<string, SectionModel>, used: Set<object>) {
  type Owner = Binding | { macro: A.Macro; circle?: Mistake };
  const edges = new Map<object, { to: Owner; at: A.Span; scope: Scope }[]>(), nothing: Value = { t: "null" }, done = new Set<object>();
  const inside = (scope: Scope, names: string[]): Scope => ({ module: scope.module, up: scope, names: new Map(names.map((n) => [n.replace("$", ""), nothing])) });
  const say = (scope: Scope, code: "unknown" | "ambiguous", message: string, at: A.Span) => scope.module.report.add(code, message, at.from, at.to);

  const walk = (node: unknown, scope: Scope, owner?: object): void => {
    if (Array.isArray(node)) { for (const x of node) walk(x, scope, owner); return; }
    if (typeof node !== "object" || !node) return;
    const n = node as { kind?: string } & Record<string, unknown>;
    if (n.kind === "let") return;
    if (n.kind === "ref") {
      const ref = node as A.Ref, found = lookup(ref.name, scope);
      if (found && isBinding(found)) { used.add(found.let); if (owner) edges.get(owner)!.push({ to: found, at: ref, scope }); } else if (!found) {
        let shared = false;
        for (let s: Scope | undefined = scope; s; s = s.up) shared ||= !!s.shared?.has(ref.name);
        say(scope, shared ? "ambiguous" : "unknown", shared ? `More than one imported file has $${ref.name}` : `There is no $${ref.name}${hint(ref.name, names(scope))}`, ref);
      }
      walk(ref.args, scope, owner);
      return;
    }
    if (n.kind === "block") {
      const block = node as A.Block, inner = inside(scope, []);
      for (const l of block.lets) { walk(l.value, inner, owner); inner.names.set(l.name.text, nothing); }
      walk(block.result, inner, owner);
      return;
    }
    if (Array.isArray(n.stages) || n.kind === "apply") for (const stage of (n.stages ?? n.calls) as A.Stage[]) {
      const name = stage.name.text, macro = scope.module.macros.get(name);
      if (macro) { used.add(macro.macro); if (owner) edges.get(owner)!.push({ to: macro, at: stage.name, scope }); } else if (!Object.hasOwn(STANDARD, name) && !Object.hasOwn(OPERATORS, name)) say(scope, "unknown", `There is no macro ${name}${hint(name, [...scope.module.macros.keys(), ...Object.keys(STANDARD), ...Object.keys(OPERATORS)])}`, stage.name);
      walk(stage.args, scope, owner);
      if (stage.body) walk(stage.body, inside(scope, stage.parameters?.map((p) => p.text) ?? []), owner);
    }
    for (const key in n) if (key !== "stages" && key !== "calls" && typeof n[key] === "object") walk(n[key], scope, owner);
  };
  const lets = (scope: Scope) => {
    for (const b of scope.names.values()) {
      if (!isBinding(b) || b.scope !== scope) continue;
      edges.set(b, []);
      walk(b.let.parameters?.map((p) => p.default), scope, b);
      walk(b.let.value, inside(scope, b.let.parameters?.map((p) => p.name.text) ?? []), b);
    }
  };
  for (const { module, file } of modules) {
    lets(module.scope);
    for (const m of module.macros.values()) {
      if (m.module !== module) continue;
      edges.set(m, []);
      walk(m.macro.parameters.map((p) => p.default), module.scope, m);
      walk(m.macro.body, inside(module.scope, m.macro.parameters.map((p) => p.name.text)), m);
    }
    for (const item of file.items) if (item.kind !== "let" && item.kind !== "macro" && item.kind !== "section" && item.kind !== "import") walk(item, module.scope);
  }
  for (const s of sections.values()) { lets(s.scope); walk(s.node.items, s.scope); }

  const path: { owner: Owner; at?: { at: A.Span; scope: Scope } }[] = [];
  const visit = (owner: Owner, at?: { at: A.Span; scope: Scope }) => {
    const from = path.findIndex((p) => p.owner === owner);
    if (from >= 0) {
      const name = "let" in owner ? `$${owner.let.name.text}` : owner.macro.name.text, circle = new Mistake(at!.scope.module.report, "circle", `${name} needs itself`, at!.at);
      circle.add();
      for (const p of path.slice(from)) p.owner.circle ??= circle;
      return;
    }
    if (done.has(owner)) return;
    path.push({ owner, at });
    for (const e of edges.get(owner) ?? []) visit(e.to, e);
    path.pop();
    done.add(owner);
  };
  for (const owner of edges.keys()) visit(owner as Owner);
}
function* names(scope: Scope) { for (let s: Scope | undefined = scope; s; s = s.up) yield* s.names.keys(); }
