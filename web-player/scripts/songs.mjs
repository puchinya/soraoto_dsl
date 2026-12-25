// Loads songs into the engine outside the browser, for measurements and tests. Plays nothing.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../../engine/compiler/index.mjs";
import { buildPlan } from "../../engine/compiler/plan.mjs";
import { createEngine, descriptorOf } from "../../engine/host/engine.mjs";
import { chooseInstrument } from "../src/js/instruments.mjs";
import { modules } from "./files.mjs";

export const RATE = 48000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const compiled = Object.fromEntries([...modules].map(([served, file]) => [served, new WebAssembly.Module(readFileSync(path.join(root, file)))]));
export const engineWith = (workers) => createEngine({ engine: compiled["wasm/engine.wasm"], relay: compiled["wasm/relay.wasm"], sampleRate: RATE, workers });
export const engine = await engineWith(4);
const load = (module) => {
  if (module.startsWith("builtin:")) return { module, descriptor: engine.builtins.get(module) };
  const own = compiled[module.replace("../", "")];
  return { module: own, descriptor: descriptorOf(own), memory: "shared" };
};

/** The compiled song and what `buildPlan` makes of it. Without a plan if the song has errors. */
export async function read(file) {
  const ir = compile(readFileSync(file, "utf8"));
  return { ir, ...(ir.diagnostics.some((d) => d.kind === "error") ? {} : await buildPlan(ir, { load, choose: chooseInstrument })) };
}

/** Both channels of a loaded song, from sample `from`. By default to 3 s after the end. `onBlock` is called after each 128 samples. */
export async function render(song, from = 0, frames = Math.ceil((song.length + 3 * RATE) / 128) * 128, onBlock = () => {}) {
  const x = [new Float32Array(frames), new Float32Array(frames)];
  let at = 0;
  await song.render({ at: from, frames, onBlock(l, r) { x[0].set(l, at); x[1].set(r, at); at += 128; onBlock(at / 128); } });
  return x;
}
