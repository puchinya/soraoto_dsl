// Loads songs into the engine outside the browser, for measurements and tests. Plays nothing.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Catalog } from "../../engine/compiler/index.ts";
import { type Song, type Source, descriptorOf, engineHere } from "../../engine/host/engine.ts";
import { openPackage } from "../../engine/ui/archive.ts";
import { errorsOf, songCompiler } from "../src/core/song.ts";
import { built } from "./files.ts";

export const RATE = 48000;
export const catalog: Catalog = JSON.parse(readFileSync(built.get("wasm/catalog.json")!, "utf8"));
/** The modules by the path of their file from the page, without its extension. */
const compiled = Object.fromEntries(await Promise.all([...built].filter(([served]) => /\.(?:wasm|soraotoplug)$/.test(served)).map(async ([served, file]) => {
  const body = readFileSync(file);
  return [served.replace(/\.\w+$/, ""), new WebAssembly.Module(served.endsWith(".wasm") ? body : await (await openPackage(new Blob([body]))).code.arrayBuffer())] as const;
})));
export const engineWith = (workers: number) => engineHere({ engine: compiled["wasm/engine"], relay: compiled["wasm/relay"], sampleRate: RATE, workers });
export const engine = await engineWith(4);
const moduleOf = (name: string) => compiled[name.replace(/\.(?:wasm|soraotoplug)$/, "")] ?? compiled[`wasm/plugins/dsp/${name}/plugin`];

/** The song with its plan and diagnostics, as in the page. */
export const compileSong = songCompiler({ catalog, describe: async (uri) => descriptorOf(moduleOf(uri)) });

/** The sources for `engine.load(plan, sources)`. */
export const sourcesOf = (sources: Awaited<ReturnType<typeof compileSong>>["sources"]) => sources.map(({ files: _, slots: __, ...s }): Source => (s.module.startsWith("builtin:") ? s : { ...s, module: moduleOf(s.module), memory: "shared" }));
/** Compiles a file for `engine.load(plan, sources)`. A song with an error is refused. */
export async function read(file: string) {
  const made = await compileSong(readFileSync(file, "utf8")), [wrong] = errorsOf(made);
  if (wrong) throw new Error(`${path.basename(file)}:${wrong.line}:${wrong.column}: ${wrong.message}`);
  return { ...made, named: made.sources, sources: sourcesOf(made.sources) };
}

/** Both channels of a loaded song, from sample `from`. By default to 3 s after the end. `onBlock` is called after each 128 samples. */
export async function render(song: Song, from = 0, frames = Math.ceil((song.length + 3 * RATE) / 128) * 128, onBlock: (blocks: number) => void = () => {}) {
  const x = [new Float32Array(frames), new Float32Array(frames)];
  let at = 0;
  await song.render({ at: from, frames, onBlock(l, r) { x[0].set(l, at); x[1].set(r, at); at += 128; onBlock(at / 128); } });
  return x;
}
