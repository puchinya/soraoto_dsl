// `let` and `macro`: what a song defines, and where it uses it.
import type * as A from "../../../engine/compiler/ast.ts";
import { type NameKind, checkName } from "./structure.ts";
import { type Change, insert, refuse, replace, strike, textOf } from "./text.ts";
import { type Song, channelsOf, nameOf, sectionOf, walk } from "./tree.ts";

export type Sort = "notes" | "drums" | "chords" | "lyrics" | "curve" | "effects" | "device" | "function" | "value" | "macro";
export interface Use extends A.Span { section?: string; track?: string; inside?: string }
export interface Definition { node: A.Let | A.Macro; name: string; section?: string; sort: Sort; uses: Use[] }

function sortOf(n: A.Let | A.Macro): Sort {
  if (n.kind === "macro") return "macro";
  if (n.sort) return n.sort as Sort;
  const v = n.value;
  return v.kind === "piped" ? ("lanes" in v.of && v.of.lanes ? "drums" : v.of.kind === "chords" ? "chords" : "notes") : v.kind === "component" ? "device" : n.parameters ? "function" : "value";
}
/** Every definition with its uses. `standard` has the uses of macros that the song does not define. */
export function definitions(file: Song): { all: Definition[]; standard: Map<string, Use[]> } {
  const all: Definition[] = [], standard = new Map<string, Use[]>();
  type Env = Map<string, Definition | null>;
  const own = (list: readonly { kind: string }[], section: string | undefined, up: Env): Env => {
    const env = new Map(up);
    for (const i of list as (A.Let | A.Macro)[]) if (i.kind === "let" || i.kind === "macro") { const d: Definition = { node: i, name: i.name.text, ...(section && { section }), sort: sortOf(i), uses: [] }, key = (i.kind === "macro" ? "" : "$") + d.name; if (section && env.get(key)?.section === section) continue; all.push(d); env.set(key, d); }
    return env;
  };
  const hide = (env: Env, names: readonly string[]) => { const e = new Map(env); for (const n of names) e.set(`$${n.replace("$", "")}`, null); return e; };
  const go = (n: unknown, env: Env, at: Omit<Use, "from" | "to">): void => {
    if (Array.isArray(n)) { for (const x of n) go(x, env, at); return; }
    if (!n || typeof n !== "object") return;
    const x = n as { kind?: string; name?: A.Word } & Record<string, unknown>;
    if (x.kind === "section") { at = { section: x.name!.text }; env = own((n as A.Section).items, x.name!.text, env); }
    else if (["track", "bus", "group", "instrument"].includes(x.kind!)) at = { track: x.name!.text };
    else if (x.kind === "master") at = { track: "master" };
    else if (x.kind === "part") at = { ...at, track: x.name!.text };
    else if (x.kind === "let" || x.kind === "macro") { at = { ...at, inside: x.name!.text }; env = hide(env, ((n as A.Let).parameters ?? []).map((p) => p.name.text)); }
    else if (x.kind === "block") { env = new Map(env); for (const l of (n as A.Block).lets) { go(l.value, env, at); env.set(`$${l.name.text}`, null); } go((n as A.Block).result, env, at); return; }
    else if (x.kind === "ref") { const r = n as A.Ref; env.get(`$${r.name}`)?.uses.push({ from: r.from + 1, to: r.from + 1 + r.name.length, ...at }); }
    for (const list of [x.stages, x.calls]) if (Array.isArray(list)) for (const c of list as A.Stage[]) {
      const use = { from: c.name.from, to: c.name.to, ...at }, d = env.get(c.name.text);
      if (d) d.uses.push(use); else standard.set(c.name.text, [...(standard.get(c.name.text) ?? []), use]);
      go(c.args, env, at);
      if (c.body) go(c.body, hide(env, (c.parameters ?? []).map((p) => p.text)), at);
    }
    for (const k in x) if (typeof x[k] === "object" && !["name", "stages", "calls"].includes(k)) go(x[k], env, at);
  };
  go(file.items, own(file.items, undefined, new Map()), {});
  return { all, standard };
}
export function renameDefinition(file: Song, d: Definition, fresh: string): Change[] {
  if (d.name === fresh) return [];
  checkName(d.section ? { items: sectionOf(file, d.section).items as unknown as A.Top[] } : file, fresh, "definition" satisfies NameKind);
  return [d.node.name, ...d.uses].flatMap((u) => replace(u, fresh));
}
export function removeDefinition(source: string, d: Definition): Change[] { return d.uses.some((u) => u.inside !== d.name) ? refuse("taken", d.name) : strike(source, d.node); }
/** Adds `let …` or `macro …`, after the others or before the first track. */
export function addDefinition(source: string, file: Song, text: string): Change[] {
  const last = file.items.findLast((i) => i.kind === "let" || i.kind === "macro"), next = file.items.find((i) => ["track", "group", "instrument", "bus", "master", "section", "arrangement"].includes(i.kind));
  if (last) return insert(last.to, `${text.includes("\n") ? "\n\n" : "\n"}${text}`);
  return next ? insert(next.from, `${text}\n\n`) : insert(source.trimEnd().length, `${source.trim() ? "\n\n" : ""}${text}\n`);
}
/** `import "riffs.soraoto"`, after the others or at the top. */
export function addImport(source: string, file: Song, name: string): Change[] {
  const all = file.items.filter((i) => i.kind === "import"), path = JSON.stringify(name);
  if (all.some((i) => !i.plugin && i.file.value === name)) return [];
  const last = all.at(-1), first = file.items.find((i) => i.kind !== "song_setting" && i.kind !== "import"), setting = file.items.findLast((i) => i.kind === "song_setting");
  return last ? insert(last.to, `\nimport ${path}`) : setting ? insert(setting.to, `\n\nimport ${path}`) : insert(first?.from ?? source.length, `import ${path}\n${first ? "\n" : ""}`);
}
const INSTALLED = /^(?:\.\/)?Plugins\/(.+)\.(?:wasm|soraotoplug)$/;
/** The ID of an installed plugin that an import names. */
export const pluginIn = (i: Extract<A.Top, { kind: "import" }>) => (i.byId ? i.file.value : i.plugin ? INSTALLED.exec(i.file.value)?.[1] : undefined);
/** The plugin that an import names, with where it is. */
const sourceOf = (i: Extract<A.Top, { kind: "import" }>) => (i.plugin ? !i.byId && /^server:/.test(i.file.value) ? JSON.stringify(i.file.value) : pluginIn(i) : undefined);
/** The import of an installed plugin and its name in this song. `path` is what stands after `from`. A song that has it already stays as it is. */
export function importPlugin(source: string, file: Song, { plugin, name, path }: { plugin: string; name: string; path: string }, known: Iterable<string>): { changes: Change[]; name: string } {
  const all = file.items.filter((i) => i.kind === "import"), here = all.find((i) => sourceOf(i) === (path.startsWith('"server:') ? path : plugin));
  if (here) return { changes: [], name: here.plugin!.text };
  const taken = new Set([...known, ...all.flatMap((i) => i.plugin?.text ?? []), ...channelsOf(file).map(nameOf), ...file.items.flatMap((i) => (i.kind === "let" || i.kind === "macro" ? i.name.text : []))]);
  const base = name.normalize("NFKD").split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join("").replace(/^\d+/, "") || "Plugin";
  let fresh = base, n = 2;
  while (taken.has(fresh)) fresh = `${base}${n++}`;
  const last = all.at(-1), setting = file.items.findLast((i) => i.kind === "song_setting"), text = `import plugin ${fresh} from ${path}`;
  return { changes: last ? insert(last.to, `\n${text}`) : setting ? insert(setting.to, `\n\n${text}`) : insert(0, `${text}\n\n`), name: fresh };
}
export const importsOf = (file: Song) => file.items.filter((i): i is Extract<A.Top, { kind: "import" }> => i.kind === "import" && !i.plugin);
export function removeImport(source: string, file: Song, name: string): Change[] { return importsOf(file).filter((i) => i.file.value === name).flatMap((i) => strike(source, i)); }
export function renameImport(file: Song, name: string, fresh: string): Change[] { return importsOf(file).filter((i) => i.file.value === name).flatMap((i) => replace(i.file, JSON.stringify(fresh))); }
/** The text of a definition with the ones that it needs. */
export function withNeeds(file: Song, d: Definition): Definition[] {
  const { all } = definitions(file), out = new Set<Definition>(), add = (x: Definition) => { if (out.has(x)) return; out.add(x); for (const y of all) if (y !== x && !y.section && y.uses.some((u) => u.from >= x.node.from && u.to <= x.node.to)) add(y); };
  add(all.find((x) => x.node.from === d.node.from) ?? refuse("gone", d.name));
  return [...out].sort((a, b) => a.node.from - b.node.from);
}

/** `|> Transpose(12st)` on a track, after the others. */
export function applyMacro(source: string, track: A.Track, text: string): Change[] {
  const now = track.items.find((i) => i.kind === "apply");
  if (now) return insert(now.to, ` |> ${text}`);
  const end = track.items.at(-1);
  return end ? insert(end.to, `\n${/^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", end.from) + 1))![0] || "  "}apply: ${text}`) : replace({ from: track.to - 1, to: track.to }, `\n  apply: ${text}\n}`);
}
/** The macros of a part, `Lead { … } |> Humanize(…)`. */
export function addStage(node: { to: number }, text: string): Change[] { return insert(node.to, ` |> ${text}`); }
export function removeStage(source: string, file: Song, call: A.Span): Change[] {
  let whole: A.Span | undefined;
  walk(file.items, (n) => { const a = n as unknown as { kind?: string; calls?: A.Call[] }; if (a.kind === "apply" && a.calls!.length === 1 && a.calls![0].from === call.from) whole = n; });
  if (whole) return strike(source, whole);
  const front = /\s*\|>\s*$/.exec(source.slice(0, call.from));
  if (front) return [{ from: front.index, to: call.to, text: "" }];
  const next = /^\s*\|>\s*/.exec(source.slice(call.to));
  return [{ from: call.from, to: call.to + (next?.[0].length ?? 0), text: "" }];
}
/** Sets arguments of a call by their names. `names` has the parameters of the macro in order, and `null` takes one out. */
export function putArguments(source: string, call: A.Call | A.Stage, names: readonly string[], values: Record<string, string | null>): Change[] {
  const list = (call.args ?? []).map((a, n) => ({ name: a.name?.text ?? names[n], text: textOf(source, a.value) }));
  for (const [name, text] of Object.entries(values)) {
    const at = list.findIndex((a) => a.name === name);
    if (text === null) { if (at >= 0) list.splice(at, 1); } else if (at >= 0) list[at].text = text; else list.push({ name, text });
  }
  const end = "body" in call && call.body ? (call.args?.at(-1)?.to ?? call.name.to - 1) + 1 : call.to;
  return [{ from: call.name.to, to: end, text: `(${list.map((a) => (a.name ? `${a.name}: ${a.text}` : a.text)).join(", ")})` }];
}
export const putArgument = (source: string, call: A.Call | A.Stage, names: readonly string[], name: string, text: string | null) => putArguments(source, call, names, { [name]: text });
