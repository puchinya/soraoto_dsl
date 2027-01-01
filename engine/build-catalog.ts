// Makes build/engine/catalog.json from the released plugins, and from the descriptors and presets of the effects.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { type Catalog, catalogEntry } from "./compiler/catalog.ts";
import { released } from "./released.ts";

const RELEASED = await released();

/** The effects inside the engine, by the name in a song (docs/specs/plugins/effects/standard-effects-spec.md): their folder. */
const EFFECTS: Record<string, string> = {
  Gain: "gain", EQ: "eq", Compressor: "compressor", Limiter: "master-limiter", Delay: "delay", StereoDelay: "stereo-delay", Sidechain: "sidechain", Reverb: "reverb", ChannelStrip: "channel-strip", Distortion: "distortion", Chorus: "chorus", NoiseGate: "noise-gate", Flanger: "flanger", Phaser: "phaser", Tremolo: "tremolo", AutoFilter: "auto-filter", Expander: "expander", DeEsser: "de-esser", Enveloper: "enveloper", MultibandCompressor: "multiband-compressor", AmpSimulator: "amp-simulator", Bitcrusher: "bitcrusher", Exciter: "exciter", PitchShifter: "pitch-shifter",
};

/** Every effect has the version of its crate, and all of them are one release. */
const VERSION = /^version = "(.+)"/m.exec(readFileSync(new URL("Cargo.toml", import.meta.url), "utf8"))?.[1] ?? "0.1.0";
/** The texts in the archive of an effect: its screen and its guide. */
const textsOf = (folder: URL): Record<string, string> => existsSync(folder) ? Object.fromEntries(readdirSync(folder, { recursive: true }).map(String).filter((f) => /\.(?:soraotoui|md)$/.test(f)).sort().map((f) => [f.replaceAll("\\", "/"), readFileSync(new URL(f, folder), "utf8")])) : {};

const isPicture = (f: string) => /\.(?:png|webp)$/.test(f);
const picturesOf = (folder: URL) => existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String).filter(isPicture).sort().map((f) => f.replaceAll("\\", "/")) : [];

export function makeCatalog(): Catalog {
  const catalog: Catalog = {};
  for (const [name, { module, body, descriptor, files, presets }] of Object.entries(RELEASED)) {
    const paths = [...files.keys()].sort(), pictures = paths.filter(isPicture);
    catalog[name] = catalogEntry(descriptor, module, presets, Object.fromEntries(paths.filter((f) => !isPicture(f)).map((f) => [f, new TextDecoder().decode(files.get(f))])));
    if (pictures.length) catalog[name].pictures = pictures;
    catalog[name].file = { sha256: createHash("sha256").update(body).digest("hex"), size: body.length, form: "soraotoplug" };
  }
  for (const [name, folder] of Object.entries(EFFECTS)) {
    const file = (n: string) => new URL(`crates/effects/${folder}/${n}`, import.meta.url), read = (n: string) => JSON.parse(readFileSync(file(n), "utf8"));
    const presets = existsSync(file("presets.json")) ? read("presets.json") : {}, names = Object.keys(presets).sort();
    catalog[name] = catalogEntry({ version: VERSION, ...read("descriptor.json") }, `builtin:soraoto/${folder}`, Object.fromEntries(names.map((n) => [n, presets[n].values])), textsOf(file("archive/")));
    const pictures = picturesOf(file("archive/"));
    if (pictures.length) catalog[name].pictures = pictures;
    if (names.length) catalog[name].presets_about = Object.fromEntries(names.map((n) => [n, presets[n].comment]));
  }
  return catalog;
}
