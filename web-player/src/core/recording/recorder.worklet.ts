// The audio thread: hands on what comes in, with the frame of the output that it came at. The same clock counts the song.
declare class AudioWorkletProcessor { port: MessagePort }
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: unknown): void;

/** Frames of one message, and messages that may be on the way before memory is taken anew. */
export const CHUNK = 2048;
const POOL = 96;
/** `frame` is that of the first sample. `sound` has one channel after the other. */
export interface Came { frame: number; frames: number; sound: Float32Array<ArrayBuffer>; channels: number }
/** Which channels of the input count, whether they are heard, and buffers that come back. */
export type ToRecorder = { picks: number[] } | { monitor: boolean } | { back: Float32Array<ArrayBuffer> } | { end: true };

class Recorder extends AudioWorkletProcessor {
  picks = [0]; monitor = false; ended = false;
  pool: Float32Array<ArrayBuffer>[] = Array.from({ length: POOL }, () => new Float32Array(2 * CHUNK));
  now = this.pool.pop()!; at = 0; first = 0;
  constructor() {
    super();
    this.port.onmessage = ({ data }: { data: ToRecorder }) => {
      if ("back" in data) this.pool.push(data.back);
      else if ("monitor" in data) this.monitor = data.monitor;
      else if ("picks" in data) { this.send(); this.picks = data.picks; }
      else this.ended = true;
    };
  }
  send() {
    if (!this.at) return;
    const { now, at, picks } = this, channels = picks.length;
    // The second channel goes next to the first one.
    if (at < CHUNK && channels > 1) now.copyWithin(at, CHUNK, CHUNK + at);
    this.port.postMessage({ frame: this.first, sound: now, channels, frames: at }, [now.buffer]);
    this.now = this.pool.pop() ?? new Float32Array(2 * CHUNK);
    this.at = 0;
  }
  process([input]: Float32Array[][], [out]: Float32Array[][]) {
    if (this.ended) return false;
    // The browser left some blocks out.
    if (this.at && this.first + this.at !== currentFrame) this.send();
    if (!this.at) this.first = currentFrame;
    const n = out[0].length;
    for (let c = 0; c < this.picks.length; c++) {
      const from = input[this.picks[c]], to = c * CHUNK + this.at;
      if (from) this.now.set(from, to); else this.now.fill(0, to, to + n);
    }
    if (this.monitor) for (let c = 0; c < out.length; c++) { const from = input[this.picks[c] ?? this.picks[0]]; if (from) out[c].set(from); }
    this.at += n;
    if (this.at >= CHUNK) this.send();
    return true;
  }
}
registerProcessor("soraoto-recorder", Recorder);
