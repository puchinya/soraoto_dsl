// The only per-block JS: call sink_pull and take the final block.
// Silent on purpose: the PCM is compared by hash and the output stays at zero.
import { CTL, FRAMES, hash, instantiate } from "./gate-core.ts";
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: unknown): void;

class Sink extends AudioWorkletProcessor {
  host: Record<string, any>; pcm: Float32Array; read: Uint32Array; total: number; h: number;
  constructor({ processorOptions: o }) {
    super();
    this.host = instantiate(o.modules, o.setup, o.thread).host;
    this.pcm = new Float32Array(o.setup.memory.buffer);
    this.read = new Uint32Array(o.setup.memory.buffer, CTL + 4, 1);
    this.total = o.total;
    this.h = 2166136261;
  }
  process(_, [out]) {
    const before = this.read[0];
    const p = this.host.sink_pull(CTL) >> 2;
    const block = this.pcm.subarray(p, p + FRAMES);
    for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] = block[i] * 0;
    if (this.read[0] === before) return true;
    this.h = hash(this.h, block);
    if (this.read[0] < this.total) return true;
    this.port.postMessage({ hash: this.h });
    return false;
  }
}
registerProcessor("gate-sink", Sink);
