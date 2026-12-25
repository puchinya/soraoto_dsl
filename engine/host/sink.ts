// The audio thread: takes finished blocks from the engine. Runs no plugin and never waits.
import type { EngineExports } from "./types.ts";

declare class AudioWorkletProcessor { port: MessagePort }
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: unknown): void;
export interface SinkOptions { module: WebAssembly.Module; memory: WebAssembly.Memory; stack: number; engine: number }

class Sink extends AudioWorkletProcessor {
  x: EngineExports; engine: number; memory: WebAssembly.Memory; ended = false; from = 0; block?: Float32Array;
  constructor({ processorOptions: { module, memory, stack, engine } }: { processorOptions: SinkOptions }) {
    super();
    this.x = new WebAssembly.Instance(module, { env: { memory } }).exports as unknown as EngineExports;
    this.x.__stack_pointer.value = stack;
    this.engine = engine;
    this.memory = memory;
    // A number is the frame that the song waits for. Without one this is the end, and the answer tells that this thread
    // does not touch the memory again.
    this.port.onmessage = ({ data }) => { if (typeof data === "number") this.from = data; else this.ended = true; this.port.postMessage(null); };
  }
  process(_: unknown, [[left, right]]: Float32Array[][]) {
    if (this.ended) return false;
    if (currentFrame < this.from) return true;
    const p = this.x.engine_pull(this.engine) >>> 0;
    if (!p) return true;
    // The block always lies at the same address.
    this.block ??= new Float32Array(this.memory.buffer, p, 2 * left.length);
    left.set(this.block.subarray(0, left.length));
    right.set(this.block.subarray(left.length));
    return true;
  }
}
registerProcessor("soraoto-sink", Sink);
