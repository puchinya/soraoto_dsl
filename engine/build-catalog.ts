// Makes build/engine/catalog.json from the descriptors and presets of the instruments and effects.
import { existsSync, readFileSync } from "node:fs";
import type { Catalog, CatalogParameter } from "./compiler/catalog.ts";

/** Name in a song (docs/specs/plugins/effects/standard-effects-spec.md): module, folder from the root. */
const SOURCES: Record<string, [module: string, folder: string]> = {
  SuperSynth: ["super-synth", "wasm/plugins/dsp/super-synth"],
  DrumMachine: ["drum-machine", "wasm/plugins/dsp/drum-machine"],
  ...Object.fromEntries(Object.entries({
    Gain: "gain", EQ: "eq", Compressor: "compressor", Limiter: "master-limiter", Delay: "delay", StereoDelay: "stereo-delay", Sidechain: "sidechain", Reverb: "reverb", ChannelStrip: "channel-strip",
  }).map(([name, folder]) => [name, [`builtin:soraoto/${folder}`, `engine/crates/effects/${folder}`]])),
};

export function makeCatalog(): Catalog {
  const catalog: Catalog = {};
  for (const [name, [module, folder]] of Object.entries(SOURCES)) {
    const file = (n: string) => new URL(`../${folder}/${n}`, import.meta.url), read = (n: string) => JSON.parse(readFileSync(file(n), "utf8"));
    const d = read("descriptor.json"), presets = existsSync(file("presets.json")) ? read("presets.json") : {};
    const parameters = d.parameters.map((p: any): CatalogParameter => ({
      path: p.path, type: p.type, min: p.min ?? 0, max: p.max ?? (p.enum_values?.length ?? 2) - 1, unit: p.unit, ...(p.enum_values && { values: p.enum_values }),
      default: p.type === "enum" ? p.enum_values[p.default] ?? p.default : p.type === "bool" ? !!p.default : p.default, automation: p.automation,
    }));
    const key = d.audio_buses.find((b: any) => b.direction === "input" && b.role === "sidechain");
    catalog[name] = { id: d.id, module, kind: d.kinds[0], parameters, presets: Object.fromEntries(Object.keys(presets).sort().map((n) => [n, presets[n].values])), ...(key && { sidechain: key.id }) };
  }
  return catalog;
}
