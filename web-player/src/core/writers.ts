import type { FromCodec, ToCodec } from "./codec.worker.ts";
import type { FileFormat, OpenWriter, Writer, WriterOptions } from "./formats.ts";
import { canEncodeOpus, opusWriter } from "./opus.ts";
import { wavWriter } from "./wav.ts";

/** The writers of one export. `close` ends whatever is not done, and gives the memory of the codecs back. */
export function writers(): { open: OpenWriter; close(): void } {
  let worker: Worker | undefined, last = 0;
  const waiting = new Map<number, { took: (() => void)[]; done(m: { body: Blob } | { error: string }): void }>();
  function start() {
    const w = new Worker(new URL("./codec.worker.ts", import.meta.url), { type: "module" });
    w.addEventListener("message", ({ data }: MessageEvent<FromCodec>) => { const f = waiting.get(data.id); if ("took" in data) f?.took.shift()?.(); else { waiting.delete(data.id); f?.done(data); } });
    // The worker itself did not start.
    w.addEventListener("error", (e) => { e.preventDefault(); for (const f of waiting.values()) { f.took.forEach((g) => g()); f.done({ error: e.message || "the codec did not start" }); } waiting.clear(); });
    return w;
  }
  function coded(format: Exclude<FileFormat, "wav">, options: WriterOptions): Writer {
    const w = worker ??= start(), id = ++last, took: (() => void)[] = [], send = (m: ToCodec, move: Transferable[] = []) => w.postMessage(m, move);
    let failed: string | undefined;
    const body = new Promise<Blob>((resolve, reject) => waiting.set(id, { took, done(m) { if ("body" in m) resolve(m.body); else { failed = m.error; reject(new Error(m.error)); } } }));
    body.catch(() => {});
    send({ id, format, options });
    return {
      write: (samples) => { if (failed !== undefined) return; return new Promise<void>((resolve) => { took.push(resolve); send({ id, samples }, [samples.buffer]); }); },
      end() { send({ id, end: true }); return body; },
    };
  }
  return {
    open(format, options) {
      if (format === "wav") return wavWriter(options);
      if (format !== "opus") return coded(format, options);
      const chosen = canEncodeOpus(options.channels).then((can) => (can ? opusWriter(options) : coded(format, options)));
      return { write: async (samples) => (await chosen).write(samples), end: async () => (await chosen).end() };
    },
    close() { worker?.terminate(); worker = undefined; waiting.clear(); },
  };
}
