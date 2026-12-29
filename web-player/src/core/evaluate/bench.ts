// Takes the sound of a render: measures it, packs it without a loss and keeps it as files. Runs on a thread of its own in the browser.
import { type Codec, Decoder, Encoder } from "soraoto-wasm-codecs";
import { Meter, RATE, type Table } from "./meter.ts";
import { MARGIN, type Voice, follow } from "./voice.ts";
import { type Beside, beside } from "./words.ts";

/** Samples of one file: 5 seconds. Any place can be read without the rest. */
export const PIECE = 5 * RATE;
export interface Files {
  write(folder: string, name: string, parts: Uint8Array<ArrayBuffer>[]): Promise<void>;
  /** Undefined when there is no such file. */
  read(folder: string, name: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
}
/** `tap`: its number in the render. `between`: its true peak is wanted, too. */
export interface Part { tap: number; keep: boolean; between: boolean }
const nameOf = (tap: number, piece: number) => `${tap}-${piece}.wv`;

export class Bench {
  #files: Files; #codec: () => Promise<Codec>;
  #parts = new Map<number, { meter: Meter; keep: boolean; left: Float32Array; right: Float32Array; have: number; piece: number }>();
  #folder = ""; #bytes = 0; #failed: string | undefined;
  constructor(files: Files, codec: () => Promise<Codec>) { this.#files = files; this.#codec = codec; }

  begin(folder: string, marks: number[], frames: number, parts: Part[]) {
    this.#folder = folder; this.#bytes = 0; this.#failed = undefined;
    this.#parts = new Map(parts.map((p) => [p.tap, { meter: new Meter(marks, frames, p.between), keep: p.keep, left: new Float32Array(p.keep ? PIECE : 0), right: new Float32Array(p.keep ? PIECE : 0), have: 0, piece: 0 }]));
  }
  async write(tap: number, left: Float32Array, right: Float32Array) {
    const p = this.#parts.get(tap)!;
    p.meter.write(left, right);
    if (!p.keep || this.#failed !== undefined) return;
    for (let at = 0; at < left.length;) {
      const n = Math.min(left.length - at, PIECE - p.have);
      p.left.set(left.subarray(at, at + n), p.have); p.right.set(right.subarray(at, at + n), p.have);
      at += n; p.have += n;
      if (p.have === PIECE) await this.#pack(tap);
    }
  }
  async #pack(tap: number) {
    const p = this.#parts.get(tap)!, n = p.have, name = nameOf(tap, p.piece++), samples = new Float32Array(2 * n);
    p.have = 0;
    let sounds = false;
    for (let i = 0; i < n; i++) { const l = samples[2 * i] = p.left[i], r = samples[2 * i + 1] = p.right[i]; sounds ||= l !== 0 || r !== 0; }
    // Silence is what is not there.
    if (!sounds) return;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    try {
      const encoder = new Encoder(await this.#codec(), { sampleRate: RATE, channels: 2, bitDepth: 32, frames: n }, (bytes) => { parts.push(bytes); });
      try { encoder.encode(samples); encoder.end(); } finally { encoder.close(); }
      await this.#files.write(this.#folder, name, parts);
      this.#bytes += parts.reduce((s, b) => s + b.length, 0);
    } catch (e) { this.#failed = e instanceof Error ? e.message : String(e); }
  }
  /** `failed` tells why the sound could not be kept. The tables are good all the same. */
  async end(): Promise<{ tables: [number, Table][]; bytes: number; failed?: string }> {
    for (const [tap, p] of this.#parts) if (p.have && this.#failed === undefined) await this.#pack(tap);
    const tables = [...this.#parts].map(([tap, p]): [number, Table] => [tap, p.meter.end()]);
    this.#parts.clear();
    return { tables, bytes: this.#bytes, ...(this.#failed !== undefined && { failed: this.#failed }) };
  }
  /** Samples `from` to `to` of a tap, exactly as they were rendered. */
  async read(folder: string, tap: number, from: number, to: number): Promise<[Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]> {
    const left = new Float32Array(to - from), right = new Float32Array(to - from);
    for (let piece = Math.floor(from / PIECE); piece * PIECE < to; piece++) {
      const file = await this.#files.read(folder, nameOf(tap, piece));
      if (!file) continue;
      const decoder = new Decoder(await this.#codec(), file);
      try {
        let at = piece * PIECE - from;
        for (let part; (part = decoder.read());) { for (let i = 0; i < part.length; i += 2, at++) if (at >= 0 && at < left.length) { left[at] = part[i]; right[at] = part[i + 1]; } }
      } finally { decoder.close(); }
    }
    return [left, right];
  }
  /** Follows the voice in a tap, both sides together. */
  async voice(folder: string, tap: number, from: number, to: number): Promise<Voice> { return follow(await this.#middle(folder, tap, from, to), to - from); }
  /** What a tap has in common with the whole sound that it is in. */
  async beside(folder: string, tap: number, all: number, from: number, to: number): Promise<Beside> { return beside(await this.#middle(folder, tap, from, to), await this.#middle(folder, all, from, to), to - from); }
  /** Both sides together, with `MARGIN` samples before and after. */
  async #middle(folder: string, tap: number, from: number, to: number) {
    const first = Math.max(0, from - MARGIN), [l, r] = await this.read(folder, tap, first, to + MARGIN), x = new Float32Array(to - from + 2 * MARGIN), at = first - from + MARGIN;
    for (let i = 0; i < l.length; i++) x[at + i] = (l[i] + r[i]) / 2;
    return x;
  }
}
