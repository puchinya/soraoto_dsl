// Every value of the catalog must fit its parameter, and everything in it must say what it does (spec §70.12).
import { makeCatalog } from "./build-catalog.ts";
import type { CatalogEntry } from "./compiler/catalog.ts";
import { compile } from "./compiler/index.ts";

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
// The check itself finds what is missing.
const { Gain } = catalog, [gain] = Gain.parameters;
for (const [what, bad] of Object.entries({ none: undefined, blank: " ", "the name": "Gain.", "too long": "x".repeat(MOST + 1) })) if (untold({ ...Gain, parameters: [{ ...gain, description: bad }] })[0] !== "gain") fail(`a description that is ${what} is not found`);
console.log(`${failed ? "FAIL" : "PASS"} catalog: ${values} values, ${texts} descriptions, ${examples} examples`);
process.exitCode = failed ? 1 : 0;
