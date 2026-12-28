// Sound of a sound server as its source has it (spec §71.5), and how it becomes the sound of the song.
import type { Rendered } from "./types.ts";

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
/** To another sample rate, with a windowed sinc. */
function resample(x: Float64Array, from: number, to: number): Float64Array {
  if (from === to) return x;
  const step = from / to, cut = Math.min(1, to / from) * 0.97, wide = Math.ceil(16 / cut), out = new Float64Array(Math.floor(x.length / step)), taps = new Float64Array(2 * wide);
  // Between whole rates only a few places between two samples come up, again and again.
  const whole = Number.isInteger(from) && Number.isInteger(to), k = whole ? common(from, to) : 1, p = from / k, q = to / k, known = whole && q <= 2048 ? new Array<Float64Array | undefined>(q) : null;
  const make = (part: number, taps: Float64Array) => { for (let n = 0; n < 2 * wide; n++) { const d = part + wide - 1 - n; taps[n] = (d === 0 ? cut : Math.sin(Math.PI * d * cut) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / wide)); } return taps; };
  for (let j = 0; j < out.length; j++) {
    const at = known ? Math.floor((j * p) / q) : Math.floor(j * step), h = known ? (known[j % q] ??= make(((j * p) % q) / q, new Float64Array(2 * wide))) : make(j * step - at, taps), first = at - wide + 1;
    let sum = 0;
    for (let n = Math.max(0, -first), end = Math.min(2 * wide, x.length - first); n < end; n++) sum += x[first + n] * h[n];
    out[j] = sum;
  }
  return out;
}

/** The answer of `render` for a song with this rate. `most` is how many samples may follow the lead. */
export function soundOf(body: Uint8Array, rate: number, most: number): Rendered {
  const none = () => new TypeError("the server gave no audio of one or two channels"), v = new DataView(body.buffer, body.byteOffset, body.length);
  if (body.length < HEAD) throw none();
  const [lead, channels, length] = [0, 4, 8].map((at) => v.getUint32(at, true)), format = body[12], filter = body[13], from = v.getFloat64(16, true), hz = v.getFloat32(24, true), count = v.getUint32(28, true), at = HEAD + count * 4;
  if (![1, 2].includes(channels) || !WIDTH[format] || filter > 1 || !(from >= 8000 && from <= 192000) || (count && !(hz > 0 && hz < Infinity)) || body.length !== at + channels * length * WIDTH[format]) throw none();
  if (lead > 10 * rate || Math.floor(length / (from / rate)) > lead + most) throw new RangeError("the server gave too much audio");
  const gain = Array.from({ length: count }, (_, i) => v.getFloat32(HEAD + i * 4, true)), last = count - 1;
  const audio = samples(body.subarray(at), format, filter === 1, channels, length).map((c) => {
    const y = resample(c, from, rate);
    if (count) for (let j = 0; j < y.length; j++) { const g = (j / rate) * hz, i = Math.floor(g); y[j] *= 10 ** ((i >= last ? gain[last] : gain[i] + (gain[i + 1] - gain[i]) * (g - i)) / 20); }
    return Float32Array.from(y);
  });
  if (!audio.every((c) => c.every(Number.isFinite))) throw new RangeError("the server gave a sample that is not a number");
  return { audio, lead };
}
