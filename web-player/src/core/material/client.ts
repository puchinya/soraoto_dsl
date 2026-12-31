// Asks the thread that converts and decodes audio files.
import { type Peaks, type Taken, type decode, Refusal } from "./coder.ts";
import type { AudioChange } from "../../../../engine/compiler/plan.ts";
import type { FromCoder, ToCoder } from "./coder.worker.ts";
import type { Onsets } from "./onsets.ts";

export interface Coder { take(file: Blob): Promise<Taken>; decode(file: Blob, rate: number, change?: AudioChange): ReturnType<typeof decode>; peaks(file: Blob, frames: number): Promise<Peaks>; onsets(file: Blob): Promise<Onsets> }

/** Milliseconds without work after which the thread gives its memory back. */
const REST = 10_000;
export function coder(): Coder {
  let worker: Worker | undefined, last = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const waiting = new Map<number, { done(v: any): void; failed(e: Error): void }>();
  const rest = () => { clearTimeout(timer); if (!waiting.size) timer = setTimeout(() => { worker?.terminate(); worker = undefined; }, REST); };
  function start() {
    const w = new Worker(new URL("./coder.worker.ts", import.meta.url), { type: "module" });
    w.addEventListener("message", ({ data }: MessageEvent<FromCoder>) => {
      const f = waiting.get(data.id)!;
      waiting.delete(data.id);
      if ("value" in data) f.done(data.value); else f.failed(data.fault ? new Refusal(data.fault, data.values) : new Error(data.error));
      rest();
    });
    // The thread itself did not start, or has no memory left.
    w.addEventListener("error", (e) => { e.preventDefault(); w.terminate(); if (worker === w) worker = undefined; for (const f of waiting.values()) f.failed(new Error(e.message || "the codec did not start")); waiting.clear(); });
    return w;
  }
  const ask = (m: { do: "take"; body: Blob } | { do: "onsets"; body: Blob } | { do: "decode"; body: Blob; rate: number; change?: AudioChange } | { do: "peaks"; body: Blob; frames: number }) => new Promise<any>((done, failed) => { const id = ++last; clearTimeout(timer); waiting.set(id, { done, failed }); (worker ??= start()).postMessage({ id, ...m } satisfies ToCoder); });
  return { take: (body) => ask({ do: "take", body }), decode: (body, rate, change) => ask({ do: "decode", body, rate, change }), peaks: (body, frames) => ask({ do: "peaks", body, frames }), onsets: (body) => ask({ do: "onsets", body }) };
}
