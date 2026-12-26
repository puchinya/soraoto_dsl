// The audio thread: weighs what it hears and sends the power of each tenth of a second.
import { weights } from "../../../engine/host/loudness.ts";

declare class AudioWorkletProcessor { port: MessagePort }
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;

class Weigher extends AudioWorkletProcessor {
  filters = weights(sampleRate);
  memory = [0, 1].map(() => new Float64Array(8));
  sum = 0; peak = 0; count = 0; step = Math.round(sampleRate / 10);
  process([input]: Float32Array[][]) {
    const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = this.filters, length = input[0]?.length ?? 0;
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < input.length && c < 2; c++) {
        const m = this.memory[c], x = input[c][i], y = b0 * x + b1 * m[0] + b2 * m[1] - a1 * m[2] - a2 * m[3], z = y - 2 * m[2] + m[3] - c1 * m[4] - c2 * m[5];
        m[1] = m[0]; m[0] = x; m[3] = m[2]; m[2] = y; m[5] = m[4]; m[4] = z;
        this.sum += z * z;
        if (Math.abs(x) > this.peak) this.peak = Math.abs(x);
      }
      if (++this.count === this.step) { this.port.postMessage([this.sum / this.step, this.peak]); this.sum = this.peak = this.count = 0; }
    }
    return true;
  }
}
registerProcessor("soraoto-loudness", Weigher);
