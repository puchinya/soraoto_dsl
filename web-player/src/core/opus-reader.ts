// Reads Opus from a sound server: whole files in a thread of their own, and single packets here, as those are small and may not wait.
import url from "soraoto-wasm-codecs/opus.wasm?url";
import type { Packets } from "../../../engine/host/live.ts";
import type { FromReader, ToReader } from "./opus.worker.ts";

/** Milliseconds without work after which the thread gives its memory back. */
const REST = 10_000;
function reader() {
  let worker: Worker | undefined, last = 0, timer: ReturnType<typeof setTimeout> | undefined, module: Promise<WebAssembly.Module> | undefined;
  const waiting = new Map<number, { done(channels: Float32Array[]): void; failed(e: Error): void }>();
  const end = (w: Worker) => { w.terminate(); if (worker === w) worker = undefined; }, rest = () => { clearTimeout(timer); if (!waiting.size) timer = setTimeout(() => { if (worker) end(worker); }, REST); };
  function start() {
    const w = new Worker(new URL("./opus.worker.ts", import.meta.url), { type: "module" });
    w.addEventListener("message", ({ data }: MessageEvent<FromReader>) => { const f = waiting.get(data.id); waiting.delete(data.id); if ("channels" in data) f?.done(data.channels); else f?.failed(new Error(data.error)); rest(); });
    // The thread itself did not start, or has no memory left.
    w.addEventListener("error", (e) => { e.preventDefault(); end(w); for (const f of waiting.values()) f.failed(new Error(e.message || "the codec did not start")); waiting.clear(); });
    return w;
  }
  return {
    /** The channels of a file. */
    unpack: (file: Uint8Array) => new Promise<Float32Array[]>((done, failed) => { const id = ++last, own = file.slice(); clearTimeout(timer); waiting.set(id, { done, failed }); (worker ??= start()).postMessage({ id, file: own } satisfies ToReader, [own.buffer]); }),
    /** Reads packets that belong together, one after the other. */
    async packets(channels: number): Promise<Packets> {
      module ??= WebAssembly.compileStreaming(fetch(url));
      module.catch(() => { module = undefined; });
      const [{ Codec, PacketDecoder }, code] = await Promise.all([import("soraoto-wasm-codecs"), module]);
      return new PacketDecoder(new Codec(code), channels);
    },
  };
}
export const opus = reader();
