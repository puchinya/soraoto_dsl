// Renders for the tools of an agent without a browser: the same engine and measuring, on this thread, with files in memory.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Codec } from "soraoto-wasm-codecs";
import { withTapsAt } from "../../engine/compiler/plan.ts";
import { engine, sourcesOf } from "../scripts/songs.ts";
import { Questions } from "../src/core/evaluate/ask.ts";
import { Bench } from "../src/core/evaluate/bench.ts";
import type { Hands } from "../src/core/evaluate/hands.ts";
import { hear } from "../src/core/evaluate/hear.ts";
import { Renders, type Services } from "../src/core/evaluate/renders.ts";
import { wavWriter } from "../src/core/wav.ts";

const codec = new Codec(new WebAssembly.Module(readFileSync(createRequire(import.meta.url).resolve("soraoto-wasm-codecs/wavpack.wasm"))));
/** The pages of the manual that tell of the macros. */
export const macros = async () => { const read = (name: string) => readFileSync(new URL(`../manual/en/${name}.md`, import.meta.url), "utf8"); return { macros: read("standard-macros"), operators: read("lang-streams") }; };
export const TAIL = 2 * 48000;
export const listening: Services["listening"] = async (made, { taps, ...what }, hearer, signal) => {
  const song = await engine.load(withTapsAt(made, taps), sourcesOf(made.sources), { mode: "offline" });
  try { await hear(song, TAIL, taps.length, what, hearer, signal); hearer.sung?.(song.sung()?.phrases ?? []); } finally { await song.dispose(); }
};
type Use = (name: string, input?: object) => Promise<any>;
/** Begins a job and asks for it until its end, as an agent does. What begins none is answered as it is. */
export const followed = async (use: Use, name: string, input: object = {}) => { let out = await use(name, input); while (out.state === "running") out = await use("get_render_status", { job: out.job, wait_seconds: 1 }); return out; };
export function memoryHands() {
  const files = new Map<string, Uint8Array<ArrayBuffer>>(), full = { now: false }, bench = new Bench({
    async write(folder, name, parts) { if (full.now) throw new Error("no room"); files.set(`${folder}/${name}`, new Uint8Array(await new Blob(parts).arrayBuffer())); },
    read: async (folder, name) => files.get(`${folder}/${name}`),
  }, async () => codec);
  const hands: Hands = {
    begin: async (...a) => bench.begin(...a), write: (...a) => bench.write(...a), read: (...a) => bench.read(...a), voice: (...a) => bench.voice(...a), beside: (...a) => bench.beside(...a), drop() {},
    async end() { const { tables, ...rest } = await bench.end(); return { tables: new Map(tables), ...rest }; },
    async remove(folder) { for (const name of files.keys()) if (name.startsWith(`${folder}/`)) files.delete(name); },
  };
  return { hands, files, full };
}
export function rendersFor(services: Pick<Services, "studio" | "compile">, { patience, ...more }: Partial<Services> & { /** Milliseconds that a question waits. */ patience?: number } = {}) {
  const memory = memoryHands(), counted = { renders: 0 };
  const renders = new Renders({ ...services, hands: memory.hands, folder: "renders/tab", room: async () => 2 ** 34, world: () => "", missing: async () => [], unsteady: async () => [], listening: (...a) => { counted.renders++; return listening(...a); }, ...more });
  return { renders, asks: new Questions(services.studio.session, patience), counted, ...memory, writers: () => ({ open: (_: unknown, options: Parameters<typeof wavWriter>[0]) => wavWriter(options), close() {} }) };
}
