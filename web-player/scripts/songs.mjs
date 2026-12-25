// Loads songs into the engine outside the browser, for measurements and tests. Plays nothing.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { catalogEntry } from "../../engine/compiler/catalog.ts";
import { compile } from "../../engine/compiler/index.ts";
import { buildPlan } from "../../engine/compiler/plan.ts";
import { createEngine, descriptorOf } from "../../engine/host/engine.ts";
import { errorsOf, songCompiler } from "../src/js/song.mjs";
import { built } from "./files.mjs";

export const RATE = 48000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const catalog = JSON.parse(readFileSync(path.join(root, built.get("wasm/catalog.json")), "utf8"));
const compiled = Object.fromEntries([...built].filter(([served]) => served.endsWith(".wasm")).map(([served, file]) => [served, new WebAssembly.Module(readFileSync(path.join(root, file)))]));
export const engineWith = (workers) => createEngine({ engine: compiled["wasm/engine.wasm"], relay: compiled["wasm/relay.wasm"], sampleRate: RATE, workers });
export const engine = await engineWith(4);
const moduleOf = (name) => compiled[name.endsWith(".wasm") ? name : `wasm/plugins/dsp/${name}/plugin.wasm`];

/** The song with its plan and diagnostics, as in the page. */
export const compileSong = songCompiler({ compile, buildPlan, catalogEntry, catalog, describe: async (uri) => descriptorOf(moduleOf(uri)) });

/** Compiles a file for `engine.load(plan, sources)`. A song with an error is refused. */
export async function read(file) {
  const made = await compileSong(readFileSync(file, "utf8")), [wrong] = errorsOf(made);
  if (wrong) throw new Error(`${path.basename(file)}:${wrong.line}:${wrong.column}: ${wrong.message}`);
  return { ...made, sources: made.sources.map((s) => (s.module.startsWith("builtin:") ? s : { ...s, module: moduleOf(s.module), memory: "shared" })) };
}

/** Both channels of a loaded song, from sample `from`. By default to 3 s after the end. `onBlock` is called after each 128 samples. */
export async function render(song, from = 0, frames = Math.ceil((song.length + 3 * RATE) / 128) * 128, onBlock = () => {}) {
  const x = [new Float32Array(frames), new Float32Array(frames)];
  let at = 0;
  await song.render({ at: from, frames, onBlock(l, r) { x[0].set(l, at); x[1].set(r, at); at += 128; onBlock(at / 128); } });
  return x;
}
