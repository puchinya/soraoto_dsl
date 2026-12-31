// Sound of a sound server as its source has it (spec §71.5), and how it becomes the sound of the song.
import { decode } from "./cbor.ts";
import { type Other, checkedOthers } from "./others.ts";
import { phonemesOf } from "./phonemes.ts";
import type { Rendered } from "./types.ts";

/** Gives the channels of a file of Ogg Opus at 48 kHz, without the delay of its encoder. */
export type Unpack = (file: Uint8Array) => Promise<Float32Array[]>;
/** The form of such a file, and its rate. */
const SMALL = 4, SMALL_RATE = 48000;
const HEAD = 32, WIDTH = [0, 2, 3, 4], WHOLE = [0, 32768, 8388608, 1];

/** Samples as numbers from -1 to 1, one channel after the other. `filter`: the bytes are arranged to pack well. */
function samples(bytes: Uint8Array, format: number, filter: boolean, channels: number, length: number): Float64Array[] {
  const width = WIDTH[format], up = 32 - 8 * width, raw = new Int32Array(length), floats = new Float32Array(raw.buffer);
  return Array.from({ length: channels }, (_, c) => {
    const at = c * length * width;
    raw.fill(0);
    for (let b = 0; b < width; b++) for (let i = 0; i < length; i++) raw[i] |= bytes[at + (filter ? b * length + i : i * width + b)] << (8 * b);
    if (format === 3) return Float64Array.from(floats);
    for (let i = 0, last = 0, before = 0; i < length; i++) {
      const v = raw[i], x = ((filter ? ((v >>> 1) ^ -(v & 1)) + 2 * last - before : v) << up) >> up;
      raw[i] = x; before = last; last = x;
    }
    return Float64Array.from(raw, (x) => x / WHOLE[format]);
  });
}

const common = (a: number, b: number): number => (b ? common(b, a % b) : a);
/** A windowed sinc between two sample rates: for each sample that comes out, the first one that it is made of and their weights. */
function between(from: number, to: number) {
  const step = from / to, cut = Math.min(1, to / from) * 0.97, wide = Math.ceil(16 / cut), taps = new Float64Array(2 * wide);
  // Between whole rates only a few places between two samples come up, again and again.
  const whole = Number.isInteger(from) && Number.isInteger(to), k = whole ? common(from, to) : 1, p = from / k, q = to / k, known = whole && q <= 2048 ? new Array<Float64Array | undefined>(q) : null;
  const make = (part: number, taps: Float64Array) => { for (let n = 0; n < 2 * wide; n++) { const d = part + wide - 1 - n; taps[n] = (d === 0 ? cut : Math.sin(Math.PI * d * cut) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / wide)); } return taps; };
  const middle = (j: number) => (known ? Math.floor((j * p) / q) : Math.floor(j * step));
  return { wide, step, first: (j: number) => middle(j) - wide + 1, weights: (j: number) => (known ? (known[j % q] ??= make(((j * p) % q) / q, new Float64Array(2 * wide))) : make(j * step - middle(j), taps)) };
}
/** To another sample rate. */
function resample(x: Float64Array, from: number, to: number): Float64Array {
  if (from === to) return x;
  const { wide, step, first: firstOf, weights } = between(from, to), out = new Float64Array(Math.floor(x.length / step));
  for (let j = 0; j < out.length; j++) {
    const h = weights(j), first = firstOf(j);
    let sum = 0;
    for (let n = Math.max(0, -first), end = Math.min(2 * wide, x.length - first); n < end; n++) sum += x[first + n] * h[n];
    out[j] = sum;
  }
  return out;
}
/** The same for sound that comes in pieces. What comes out is that of the whole sound, a few samples later. */
export class Resampler {
  #by: ReturnType<typeof between>; #kept = new Float32Array(0); /** Number of the first sample that is kept, and of the next one that comes out. */ #at = 0; #next = 0;
  constructor(from: number, to: number) { this.#by = between(from, to); }
  take(x: Float32Array): Float32Array {
    const { wide, first: firstOf, weights } = this.#by, all = new Float32Array(this.#kept.length + x.length), out: number[] = [];
    all.set(this.#kept); all.set(x, this.#kept.length);
    const end = this.#at + all.length;
    for (; firstOf(this.#next) + 2 * wide <= end; this.#next++) {
      const h = weights(this.#next), first = firstOf(this.#next);
      let sum = 0;
      for (let n = Math.max(0, -first); n < 2 * wide; n++) sum += all[first + n - this.#at] * h[n];
      out.push(sum);
    }
    const from = Math.max(this.#at, firstOf(this.#next));
    this.#kept = all.slice(from - this.#at);
    this.#at = from;
    return Float32Array.from(out);
  }
}

/** The answer of `render` for a phrase of `notes` notes, in a song with this rate. `most` is how many samples may follow the lead, and `outputs` the other outputs that were asked for. */
export async function soundOf(body: Uint8Array, rate: number, most: number, unpack?: Unpack, notes = 0, outputs: readonly number[] = []): Promise<Rendered> {
  const none = () => new TypeError("the server gave no audio of one or two channels"), v = new DataView(body.buffer, body.byteOffset, body.length);
  if (body.length < HEAD) throw none();
  const [lead, channels, length] = [0, 4, 8].map((at) => v.getUint32(at, true)), format = body[12], filter = body[13], flags = v.getUint16(14, true), named = (flags & 1) === 1, split = (flags & 2) === 2, from = v.getFloat64(16, true), hz = v.getFloat32(24, true), count = v.getUint32(28, true), after = HEAD + count * 4, size = named && body.length >= after + 4 ? v.getUint32(after, true) : 0, then = after + (named ? 4 + size : 0), sizeOfOthers = split && body.length >= then + 4 ? v.getUint32(then, true) : 0, at = then + (split ? 4 + sizeOfOthers : 0), small = format === SMALL && !!unpack;
  if (![1, 2].includes(channels) || !(small ? from === SMALL_RATE && !filter : WIDTH[format]) || filter > 1 || !(from >= 8000 && from <= 192000) || (count && !(hz > 0 && hz < Infinity)) || ((named || split) && body.length < at) || (small ? body.length <= at : body.length !== at + channels * length * WIDTH[format])) throw none();
  if (lead > 10 * rate || Math.floor(length / (from / rate)) > lead + most) throw new RangeError("the server gave too much audio");
  const gain = Array.from({ length: count }, (_, i) => v.getFloat32(HEAD + i * 4, true)), last = count - 1;
  const own = small ? (await unpack(body.subarray(at))).map((c) => Float64Array.from(c)) : samples(body.subarray(at), format, filter === 1, channels, length);
  if (own.length !== channels || own.some((c) => c.length !== length)) throw new TypeError("the server gave a broken sound");
  const audio = own.map((c) => {
    const y = resample(c, from, rate);
    if (count) for (let j = 0; j < y.length; j++) { const g = (j / rate) * hz, i = Math.floor(g); y[j] *= 10 ** ((i >= last ? gain[last] : gain[i] + (gain[i + 1] - gain[i]) * (g - i)) / 20); }
    return Float32Array.from(y);
  });
  if (!audio.every((c) => c.every(Number.isFinite))) throw new RangeError("the server gave a sample that is not a number");
  // The other outputs lie before the samples, each as an answer of its own.
  const others: Other[] = [];
  for (let k = then + 4; split && k < at;) {
    if (at - k < 8) throw none();
    const [bus_id, bytes] = [v.getUint32(k, true), v.getUint32(k + 4, true)], own = body.subarray(k + 8, k + 8 + bytes);
    if (bytes > at - k - 8 || own.length < HEAD || own[14] || own[15]) throw none();
    if (new DataView(own.buffer, own.byteOffset).getUint32(0, true) !== lead) throw new TypeError("the server gave an output with another lead");
    others.push({ bus_id, audio: (await soundOf(own, rate, most, unpack)).audio });
    k += 8 + bytes;
  }
  checkedOthers(others, outputs, () => {});
  return { audio, lead, ...(others.length && { outputs: others }), ...(named && { phonemes: phonemesOf(decode(body.subarray(after + 4, then)), notes, most, lead) }) };
}
