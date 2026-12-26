// Makes build/engine/catalog.json from the descriptors and presets of the instruments and effects.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { type Catalog, catalogEntry } from "./compiler/catalog.ts";

/** Name in a song (docs/specs/plugins/effects/standard-effects-spec.md): module, folder from the root. */
const SOURCES: Record<string, [module: string, folder: string]> = {
  SuperSynth: ["super-synth", "wasm/plugins/dsp/super-synth"],
  DrumMachine: ["drum-machine", "wasm/plugins/dsp/drum-machine"],
  ...Object.fromEntries(Object.entries({
    Gain: "gain", EQ: "eq", Compressor: "compressor", Limiter: "master-limiter", Delay: "delay", StereoDelay: "stereo-delay", Sidechain: "sidechain", Reverb: "reverb", ChannelStrip: "channel-strip",
  }).map(([name, folder]) => [name, [`builtin:soraoto/${folder}`, `engine/crates/effects/${folder}`]])),
};

/** Every plugin has the version of its crate, and all of them are one release. */
const VERSION = /^version = "(.+)"/m.exec(readFileSync(new URL("Cargo.toml", import.meta.url), "utf8"))?.[1] ?? "0.1.0";
/** The texts in the archive of a plugin: its screen and its guide. */
const textsOf = (folder: URL): Record<string, string> => existsSync(folder) ? Object.fromEntries(readdirSync(folder, { recursive: true }).map(String).filter((f) => /\.(?:soraotoui|md)$/.test(f)).sort().map((f) => [f.replaceAll("\\", "/"), readFileSync(new URL(f, folder), "utf8")])) : {};

/** `out` has the modules, whose content the catalog then names. */
export function makeCatalog(out?: URL): Catalog {
  const catalog: Catalog = {};
  for (const [name, [module, folder]] of Object.entries(SOURCES)) {
    const file = (n: string) => new URL(`../${folder}/${n}`, import.meta.url), read = (n: string) => JSON.parse(readFileSync(file(n), "utf8"));
    const presets = existsSync(file("presets.json")) ? read("presets.json") : {};
    catalog[name] = catalogEntry({ version: VERSION, ...read("descriptor.json") }, module, Object.fromEntries(Object.keys(presets).sort().map((n) => [n, presets[n].values])), textsOf(file("archive/")));
    if (Object.keys(presets).length) catalog[name].presets_about = Object.fromEntries(Object.keys(presets).sort().map((n) => [n, presets[n].comment]));
    if (out && !module.startsWith("builtin:")) { const body = readFileSync(new URL(`${module}.wasm`, out)); catalog[name].file = { sha256: createHash("sha256").update(body).digest("hex"), size: body.length }; }
  }
  return catalog;
}
