// The audio thread. Runs no plugin and never waits.
import type { FromSink, ToSink } from "./output.ts";
import type { EngineExports } from "./types.ts";

declare class AudioWorkletProcessor { port: MessagePort }
declare const currentFrame: number;
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
export interface SinkOptions { module: WebAssembly.Module; memory: WebAssembly.Memory; stack: number; engine: number }

/** Takes finished blocks from the memory of the engine. */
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

/** Plays the blocks that come as messages, for a page whose threads cannot share memory. The first message brings the port of the thread that computes. */
class Feed extends AudioWorkletProcessor {
  feed?: MessagePort; ended = false; from = 0;
  queue: Float32Array[] = []; at = 0; last = false;
  serial = 0; heard = 0; misses = 0;
  /** The number of the stop that the fade belongs to, or 0. */
  stopping = 0; gain = 1;
  constructor() {
    super();
    // Without a port it is the end, which the page tells when that thread is lost.
    this.port.onmessage = ({ data }) => { if (!data) { this.take(null); return; } this.feed = data as MessagePort; this.feed.onmessage = ({ data }: { data: ToSink }) => this.take(data); };
  }
  take(m: ToSink) {
    if (!m) { this.ended = true; this.feed?.close(); }
    else if ("audio" in m) { this.queue.push(m.audio); this.last = m.end; }
    else if ("from" in m) this.from = m.from;
    else { this.stopping = m.stop; if (m.now || !this.queue.length || currentFrame < this.from) this.stopped(); }
  }
  stopped() { [this.queue, this.at, this.last, this.serial, this.heard, this.misses, this.stopping, this.gain] = [[], 0, false, this.stopping, 0, 0, 0, 1]; this.tell(currentFrame); }
  tell(frame: number) { this.feed?.postMessage({ serial: this.serial, heard: this.heard, frame, misses: this.misses } satisfies FromSink); }
  process(_: unknown, [[left, right]]: Float32Array[][]) {
    if (this.ended) return false;
    if (currentFrame < this.from) return true;
    const [audio] = this.queue, n = left.length;
    if (!audio) {
      if (this.stopping) this.stopped();
      // Before the first block and after the last one nothing is missing.
      else if (this.heard && !this.last) { this.misses++; this.tell(currentFrame); }
      return true;
    }
    left.set(audio.subarray(this.at, this.at + n));
    right.set(audio.subarray(this.at + n, this.at + 2 * n));
    this.at += 2 * n;
    this.heard++;
    if (this.stopping) {
      const step = 1 / (0.01 * sampleRate);
      for (let i = 0; i < n; i++) { this.gain = Math.max(0, this.gain - step); left[i] *= this.gain; right[i] *= this.gain; }
      if (!this.gain) { this.stopped(); return true; }
    }
    if (this.at >= audio.length) { this.queue.shift(); this.at = 0; if (!this.stopping) this.tell(currentFrame + n); }
    return true;
  }
}
registerProcessor("soraoto-feed", Feed);
