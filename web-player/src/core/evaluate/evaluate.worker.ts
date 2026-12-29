// The thread that measures and keeps the sound of a render. Its files lie in the private folder of the browser.
import { Codec } from "soraoto-wasm-codecs";
import wavpack from "soraoto-wasm-codecs/wavpack.wasm?url";
import { Bench, type Part } from "./bench.ts";
import type { Table } from "./meter.ts";

export type ToBench = { id: number } & (
  | { do: "begin"; folder: string; marks: number[]; frames: number; parts: Part[] }
  | { do: "write"; tap: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }
  | { do: "end" } | { do: "read" | "voice"; folder: string; tap: number; from: number; to: number } | { do: "beside"; folder: string; tap: number; all: number; from: number; to: number });
export type FromBench = { id: number } & ({ value: unknown } | { error: string });

/** Only threads have this way to write. */
type Handle = FileSystemFileHandle & { createSyncAccessHandle(): Promise<{ write(bytes: Uint8Array, options: { at: number }): number; truncate(size: number): void; flush(): void; close(): void }> };
const folderOf = async (path: string, create: boolean) => { let at = await navigator.storage.getDirectory(); for (const name of path.split("/")) at = await at.getDirectoryHandle(name, { create }); return at; };
let codec: Promise<Codec> | undefined;
const bench = new Bench({
  async write(folder, name, parts) {
    const file = await (await folderOf(folder, true)).getFileHandle(name, { create: true }) as Handle, access = await file.createSyncAccessHandle();
    try { let at = 0; access.truncate(0); for (const p of parts) { if (access.write(p, { at }) !== p.length) throw new Error("the browser has no room"); at += p.length; } access.flush(); } finally { access.close(); }
  },
  async read(folder, name) {
    try { return new Uint8Array(await (await (await (await folderOf(folder, false)).getFileHandle(name)).getFile()).arrayBuffer()); }
    catch (e) { if ((e as Error).name === "NotFoundError") return undefined; throw e; }
  },
}, () => { codec ??= WebAssembly.compileStreaming(fetch(wavpack)).then((m) => new Codec(m)); codec.catch(() => { codec = undefined; }); return codec; });

let last: Promise<unknown> = Promise.resolve();
addEventListener("message", ({ data: m }: MessageEvent<ToBench>) => {
  last = last.then(async (): Promise<{ value: unknown; move?: Transferable[] }> => {
    if (m.do === "begin") return { value: bench.begin(m.folder, m.marks, m.frames, m.parts) };
    if (m.do === "write") return { value: await bench.write(m.tap, m.left, m.right) };
    if (m.do === "read") { const value = await bench.read(m.folder, m.tap, m.from, m.to); return { value, move: value.map((x) => x.buffer) }; }
    if (m.do === "voice") { const value = await bench.voice(m.folder, m.tap, m.from, m.to); return { value, move: Object.values(value).map((x) => x.buffer) }; }
    if (m.do === "beside") { const value = await bench.beside(m.folder, m.tap, m.all, m.from, m.to); return { value, move: Object.values(value).map((x) => x.buffer) }; }
    const value = await bench.end();
    return { value, move: value.tables.flatMap(([, t]: [number, Table]) => Object.values(t).flatMap((x) => (typeof x === "object" ? [x.buffer] : []))) };
  }).then(({ value, move }) => postMessage({ id: m.id, value } satisfies FromBench, { transfer: move ?? [] }), (e: Error) => postMessage({ id: m.id, error: e.message } satisfies FromBench));
});
