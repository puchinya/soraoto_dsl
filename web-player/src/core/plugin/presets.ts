// Presets of the user: `.soraotopreset` (spec §30.7) among the resources of the plugin.
import type { CatalogEntry } from "../../../../engine/compiler/catalog.ts";
import { type StateMap, stateBytes, stateOf } from "../../../../engine/compiler/state.ts";
import { Encoded, Float, decode, encode } from "../../../../engine/host/cbor.ts";
import { denormalize, normalize, parameter } from "../../../../engine/host/descriptor.ts";
import type { Descriptor, Parameter, Value } from "../../../../engine/host/types.ts";

/** What a preset sets: a factory preset, the parameters that differ from it, and what the song keeps for the plugin. */
export interface Settled { preset?: string; values: Record<string, Value>; state?: StateMap; files?: Record<string, string> }
/** The files of the user that the settings came from, by their slot. */
export interface Used { slot: string; name: string; sha256: string }
export interface PresetFile extends Settled { name: string; used: Used[] }

/** What the host needs of the parameters. An effect inside the engine has no module to ask. */
const described = (entry: CatalogEntry) => ({ parameters: entry.parameters.map((p) => ({ id: p.id, path: p.path, type: p.type, min: p.min, max: p.max, enum_values: p.values, scale: p.scale ?? { kind: "linear" }, read_only: p.readOnly }) as unknown as Parameter) }) as Descriptor;
/** `all` has the value of every parameter. */
export function writePreset(entry: CatalogEntry, name: string, all: Record<string, Value>, { state, files }: Pick<Settled, "state" | "files">, used: Used[] = []): Uint8Array<ArrayBuffer> {
  const d = described(entry), values = d.parameters.filter((p) => !p.read_only && all[p.path] !== undefined).map((p) => ({ parameter_id: p.id, value: { kind: "numeric", normalized: new Float(normalize(parameter(d, p.path), all[p.path])) } }));
  const configuration = { bypassed: false, program_selections: [], controller_mappings: [], parameter_values: values, ...(state && { state: new Encoded(stateBytes(state)) }), ...(files && { files }), assets: used.map((u) => ({ slot: u.slot, name: u.name, sha256: u.sha256 })) };
  return encode({ format: 1, plugin_id: entry.id, plugin_version: entry.about?.version ?? "0.1.0", meta: { name, tags: [], preset_type: "normal_preset" }, configuration }) as Uint8Array<ArrayBuffer>;
}

/** Reads a preset, and finds the factory preset with the fewest differences. */
export function readPreset(entry: CatalogEntry, bytes: Uint8Array): PresetFile {
  const d = described(entry);
  let p: any;
  try { p = decode(bytes); } catch (e) { throw new TypeError(`This is not a preset: ${e instanceof Error ? e.message : e}`); }
  const c = p?.configuration;
  if (p?.format !== 1 || typeof p.meta?.name !== "string" || !Array.isArray(c?.parameter_values)) throw new TypeError("This is not a preset");
  if (p.plugin_id !== entry.id) throw new TypeError(`This preset is for ${p.plugin_id}`);
  const all = new Map<string, number>();
  for (const { parameter_id, value } of c.parameter_values) { const q = d.parameters.find((x) => x.id === parameter_id); if (q && !q.read_only && typeof value?.normalized === "number" && value.normalized >= 0 && value.normalized <= 1) all.set(q.path, value.normalized); }
  const from = (base: Record<string, Value>) => Object.fromEntries([...all].filter(([path, n]) => { const q = parameter(d, path), was = base[path] ?? entry.parameters.find((x) => x.path === path)!.default; return Math.abs(normalize(q, was) - n) > 1e-6; }).map(([path, n]) => [path, denormalize(d, path, n)]));
  let best: Settled = { values: from({}) };
  for (const [preset, values] of Object.entries(entry.presets)) { const differ = from(values); if (Object.keys(differ).length < Object.keys(best.values).length) best = { preset, values: differ }; }
  const files = c.files && Object.entries(c.files as object).every(([, h]) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h)) ? c.files as Record<string, string> : undefined;
  return { ...best, name: p.meta.name, ...(c.state && { state: stateOf(encodeState(bytes)) }), ...(files && { files }), used: Array.isArray(c.assets) ? c.assets : [] };
}
/** The state with whole numbers and fractions told apart, which `decode` alone does not. */
const encodeState = (bytes: Uint8Array) => encode((decode(bytes, true) as { configuration: { state: unknown } }).configuration.state);
