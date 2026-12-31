// Makes build/engine/catalog.json from the descriptors and presets of the instruments and effects, and from the released plugins.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { type Catalog, catalogEntry, traitsOf } from "./compiler/catalog.ts";
import { released } from "./released.ts";

const RELEASED = await released();

/** Name in a song (docs/specs/plugins/effects/standard-effects-spec.md): module and folder from the root. */
const SOURCES: Record<string, [module: string, folder: string]> = {
  DrumMachine: ["drum-machine", "wasm/plugins/dsp/drum-machine"],
  ...Object.fromEntries(Object.entries({
    Gain: "gain", EQ: "eq", Compressor: "compressor", Limiter: "master-limiter", Delay: "delay", StereoDelay: "stereo-delay", Sidechain: "sidechain", Reverb: "reverb", ChannelStrip: "channel-strip", Distortion: "distortion", Chorus: "chorus", NoiseGate: "noise-gate", Flanger: "flanger", Phaser: "phaser", Tremolo: "tremolo", AutoFilter: "auto-filter", Expander: "expander", DeEsser: "de-esser", Enveloper: "enveloper", MultibandCompressor: "multiband-compressor", AmpSimulator: "amp-simulator", Bitcrusher: "bitcrusher", Exciter: "exciter", PitchShifter: "pitch-shifter",
  }).map(([name, folder]) => [name, [`builtin:soraoto/${folder}`, `engine/crates/effects/${folder}`]])),
};

/** Every plugin has the version of its crate, and all of them are one release. */
const VERSION = /^version = "(.+)"/m.exec(readFileSync(new URL("Cargo.toml", import.meta.url), "utf8"))?.[1] ?? "0.1.0";
/** The texts in the archive of a plugin: its screen and its guide. */
const textsOf = (folder: URL): Record<string, string> => existsSync(folder) ? Object.fromEntries(readdirSync(folder, { recursive: true }).map(String).filter((f) => /\.(?:soraotoui|md)$/.test(f)).sort().map((f) => [f.replaceAll("\\", "/"), readFileSync(new URL(f, folder), "utf8")])) : {};

const isPicture = (f: string) => /\.(?:png|webp)$/.test(f);
const picturesOf = (folder: URL) => existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String).filter(isPicture).sort().map((f) => f.replaceAll("\\", "/")) : [];

/** Puts the texts of the licenses where `soraoto-plugin-build` puts them: a long one is a file of the archive. */
function licensed(d: any, folder: URL, texts: Record<string, string>) {
  const place = ({ source, ...l }: any) => {
    const text = readFileSync(new URL(source, folder), "utf8");
    if (Buffer.byteLength(text) <= 4096) return { ...l, text };
    const file = `docs/licenses/${source.split("/").at(-1)}`;
    texts[file] = text;
    return { ...l, file };
  };
  return { ...d, license: place(d.license), third_party: [...d.third_party.map(place), { name: "Rust standard library", copyright: "Copyright (c) The Rust Project Contributors", license: "MIT", url: "https://github.com/rust-lang/rust", text: readFileSync(new URL("crates/soraoto-plugin-build/licenses/rust.txt", import.meta.url), "utf8") }] };
}

/** `out` has the files of the plugins, whose content the catalog then names. */
export function makeCatalog(out?: URL): Catalog {
  const catalog: Catalog = {};
  for (const [name, { module, body, descriptor, files, presets }] of Object.entries(RELEASED)) {
    const paths = [...files.keys()].sort(), pictures = paths.filter(isPicture);
    catalog[name] = catalogEntry(descriptor, module, presets, Object.fromEntries(paths.filter((f) => !isPicture(f)).map((f) => [f, new TextDecoder().decode(files.get(f))])));
    if (pictures.length) catalog[name].pictures = pictures;
    catalog[name].file = { sha256: createHash("sha256").update(body).digest("hex"), size: body.length, form: "soraotoplug" };
  }
  for (const [name, [module, folder]] of Object.entries(SOURCES)) {
    const file = (n: string) => new URL(`../${folder}/${n}`, import.meta.url), read = (n: string) => JSON.parse(readFileSync(file(n), "utf8"));
    const presets = existsSync(file("presets.json")) ? read("presets.json") : {};
    const texts = textsOf(file("archive/")), d = module.startsWith("builtin:") ? read("descriptor.json") : licensed(read("descriptor.json"), file(""), texts);
    catalog[name] = catalogEntry({ version: VERSION, ...d }, module, Object.fromEntries(Object.keys(presets).sort().map((n) => [n, presets[n].values])), texts);
    const pictures = picturesOf(file("archive/"));
    if (pictures.length) catalog[name].pictures = pictures;
    if (Object.keys(presets).length) catalog[name].presets_about = Object.fromEntries(Object.keys(presets).sort().map((n) => [n, presets[n].comment]));
    // Those of an effect say nothing about notes.
    if (catalog[name].kind === "instrument") catalog[name].presets_traits = Object.fromEntries(Object.keys(presets).sort().flatMap((n) => { const t = traitsOf(presets[n]); return t ? [[n, t]] : []; }));
    if (out && !module.startsWith("builtin:")) { const body = readFileSync(new URL(`${module}.wasm`, out)); catalog[name].file = { sha256: createHash("sha256").update(body).digest("hex"), size: body.length }; }
  }
  return catalog;
}
