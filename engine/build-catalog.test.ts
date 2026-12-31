// Every value of the catalog must fit its parameter, and everything in it must say what it does (spec §70.12).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { makeCatalog } from "./build-catalog.ts";
import type { CatalogEntry } from "./compiler/catalog.ts";
import { compile } from "./compiler/index.ts";
import { checkLicenses } from "./host/licenses.ts";

let failed = 0, values = 0, texts = 0, examples = 0;
const fail = (what: string) => { failed++; console.log(`FAIL ${what}`); }, catalog = makeCatalog();
/** Longer ones do not fit into the answers for an agent. */
const MOST = 220, bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** What has no good description, by its place. */
export function untold({ about, parameters, presets, presets_about, commands, slots, schema }: CatalogEntry): string[] {
  const wrong = (text: string | null | undefined, ...names: (string | undefined)[]) => { texts++; return !text?.trim() || text.length > MOST || names.some((n) => n !== undefined && bare(n) === bare(text)); };
  return [
    ...(wrong(about?.description, about?.name) ? ["itself"] : []),
    ...parameters.filter((p) => !p.hidden).flatMap((p) => [...(wrong(p.description, p.name, p.path) ? [p.path] : []), ...(p.values ?? []).flatMap((v, i) => (wrong(p.values_about?.[i], v) ? [`${p.path}: ${v}`] : []))]),
    ...Object.keys(presets).filter((n) => wrong(presets_about?.[n], n)).map((n) => `preset ${n}`),
    ...(commands ?? []).filter((c) => wrong(c.description, c.name, c.id)).map((c) => `command ${c.id}`), ...(slots ?? []).filter((s) => wrong(s.description, s.name, s.id)).map((s) => `files ${s.id}`),
    ...Object.values(schema ?? {}).flat().filter((f) => wrong(f.description, f.path)).map((f) => `state ${f.path}`),
  ];
}
for (const [name, entry] of Object.entries(catalog)) {
  const parameters = new Map(entry.parameters.map((p) => [p.path, p]));
  const check = (where: string, path: string, v: unknown) => {
    const p = parameters.get(path);
    const ok = p && (p.type === "enum" ? p.values!.includes(v as string) : p.type === "bool" ? typeof v === "boolean" : typeof v === "number" && v >= p.min && v <= p.max && (p.type === "float" || Number.isInteger(v)));
    values++;
    if (!ok) fail(`${name}.${where}: ${path} = ${JSON.stringify(v)}`);
  };
  for (const p of entry.parameters) check("default", p.path, p.default);
  for (const [preset, set] of Object.entries(entry.presets)) for (const [path, v] of Object.entries(set)) check(preset, path, v);
  for (const what of untold(entry)) fail(`${name}, ${what}: the description is missing, too long or only the name again`);
  // The examples of the guide are songs, or parts of one.
  for (const [, text] of (entry.texts?.["docs/guide.md"] ?? "").matchAll(/^```soraoto\n([^]*?)^```$/gm)) {
    examples++;
    const { diagnostics } = compile(/^section/m.test(text) ? text : `${text}\nsection A 1 { }`, { catalog });
    for (const d of diagnostics) fail(`${name}, guide: ${d.line}:${d.column} ${d.message}`);
  }
}
// Every plugin with a file of its own has its licenses (spec §24.3), and names every crate from elsewhere that is in it.
for (const [name, entry] of Object.entries(catalog)) {
  const { licenses, module, texts } = entry;
  if (module.startsWith("builtin:")) { if (licenses) fail(`${name}: it has the license of the engine`); continue; }
  try { checkLicenses({ name, license: licenses?.[0], third_party: licenses?.slice(1) }, new Map(Object.entries(texts ?? {}).map(([path, t]) => [path, Buffer.byteLength(t)]))); } catch (e) { fail((e as Error).message); }
}
const { packages, resolve: { nodes } } = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", "wasm32-unknown-unknown"], { cwd: import.meta.dirname, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }).toString());
let plugins = 0;
for (const p of packages) {
  const file = path.join(path.dirname(p.manifest_path), "descriptor.json"), all = new Set<string>(), visit = (id: string) => { if (all.has(id)) return; all.add(id); for (const d of nodes.find((n: any) => n.id === id).deps) if (d.dep_kinds.some((k: any) => k.kind === null)) visit(d.pkg); };
  if (p.source || !existsSync(file)) continue;
  plugins++; visit(p.id);
  const named = (JSON.parse(readFileSync(file, "utf8")).third_party ?? []).map((l: any) => l.name);
  for (const c of packages) if (all.has(c.id) && c.source && !named.includes(c.name)) fail(`${p.name}: ${c.name} is in it, and its license is not in third_party`);
}
if (plugins < 16) fail(`only ${plugins} plugins were looked at`);
// Each preset of an instrument says what it is good for (spec §30.9), and its number of voices is the one that it has.
// Instruments with strings of their own have a voice for each string.
const STRUNG = new Set(["acoustic_guitar", "electric_guitar", "electric_bass", "acoustic_bass", "upright_bass", "ukulele", "mandolin", "twelve_string", "banjo"]);
let traits = 0;
for (const [name, { kind, presets, presets_traits, parameters }] of Object.entries(catalog)) if (kind === "instrument") for (const [preset, values] of Object.entries(presets)) {
  const t = presets_traits?.[preset], of = (path: string) => values[path] ?? parameters.find((p) => p.path === path)?.default, drums = t?.family === "Drums";
  traits++;
  if (!t?.family || !t.roles || !t.tone || !t.genres || !t.voices || (!drums && (!t.plays || !t.techniques || !t.range))) fail(`${name}.${preset}: a trait is missing: ${JSON.stringify(t)}`);
  if (of("polyphony_limit") !== undefined && !STRUNG.has(String(of("engine_model"))) && t?.voices !== (of("voice_mode") === "poly" ? of("polyphony_limit") : 1)) fail(`${name}.${preset}: ${t?.voices} voices, but it plays ${of("polyphony_limit")} ${of("voice_mode")}`);
  if (t?.voices === 1 && t.plays !== "lines") fail(`${name}.${preset}: one voice plays no chords`);
}
if (traits < 106) fail(`only ${traits} presets of instruments were looked at`);
// The check itself finds what is missing.
const { Gain } = catalog, [gain] = Gain.parameters;
for (const [what, bad] of Object.entries({ none: undefined, blank: " ", "the name": "Gain.", "too long": "x".repeat(MOST + 1) })) if (untold({ ...Gain, parameters: [{ ...gain, description: bad }] })[0] !== "gain") fail(`a description that is ${what} is not found`);
console.log(`${failed ? "FAIL" : "PASS"} catalog: ${values} values, ${texts} descriptions, ${examples} examples`);
process.exitCode = failed ? 1 : 0;
