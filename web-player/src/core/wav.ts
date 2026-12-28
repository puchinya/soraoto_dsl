import type { Render } from "../../../engine/compiler/song.ts";
import type { Samples, Writer, WriterOptions } from "./formats.ts";
import type { Sound } from "./player.ts";

export const channelsOf = (sound: Sound) => Array.from({ length: Math.min(2, sound.numberOfChannels || 1) }, (_, c) => sound.getChannelData(c));

/** The gain that `normalize` asks for when the loudest sample is `peak` (spec §52.3). */
export const gainFor = (peak: number, normalize: Render["normalize"]) => (normalize === "off" ? 1 : normalize === "on" ? (peak ? 10 ** (-1 / 20) / peak : 1) : 1 / Math.max(1, peak));
export function gainOf(channels: Float32Array[], normalize: Render["normalize"]) {
  let peak = 0;
  if (normalize !== "off") for (const x of channels) for (const v of x) peak = Math.max(peak, Math.abs(v));
  return gainFor(peak, normalize);
}

function mix(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return x ^ (x >>> 16);
}
/** The dither of one channel from -1 to 1 LSB. Only the seed, the channel and the sample decide it (spec §52.4). */
export function ditherOf(seed: number, channel: number) {
  const key = mix(mix(mix(seed % 2 ** 32 | 0) + Math.floor(seed / 2 ** 32) | 0) + channel | 0), noise = (n: number) => (mix(mix(n | 0) + key | 0) >>> 0) / 2 ** 32;
  return (sample: number) => noise(2 * sample) - noise(2 * sample + 1);
}
/** Half goes to the even number. */
const even = (x: number) => { const n = Math.round(x); return n - x === 0.5 && n % 2 ? n - 1 : n; };

/** A format that is not PCM has two more parts. */
export const headerSize = (bitDepth: number) => (bitDepth === 32 ? 58 : 44);
/** What stands before the samples of a RIFF/WAVE. 32 bits are floating point (spec §52.2). */
export function wavHeader({ sampleRate, channels, frames, bitDepth }: { sampleRate: number; channels: number; frames: number; bitDepth: number }) {
  const float = bitDepth === 32, block = channels * bitDepth / 8, size = frames * block, out = new Uint8Array(headerSize(bitDepth)), v = new DataView(out.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, out.length - 8 + size, true); text(8, "WAVEfmt ");
  v.setUint32(16, float ? 18 : 16, true); v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, channels, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * block, true); v.setUint16(32, block, true); v.setUint16(34, bitDepth, true);
  if (float) { text(38, "fact"); v.setUint32(42, 4, true); v.setUint32(46, frames, true); }
  text(out.length - 8, "data"); v.setUint32(out.length - 4, size, true);
  return out;
}
/** The samples from `from` of the file on, as every format takes them. `first` is the number of the first channel for the dither. */
export function quantize(channels: Float32Array[], from: number, { bitDepth, dither, ditherSeed }: Pick<Render, "bitDepth" | "dither" | "ditherSeed">, gain: number, first = 0): Samples {
  const frames = channels[0].length, count = channels.length, full = 2 ** (bitDepth - 1);
  if (bitDepth === 32) {
    const out = new Float32Array(frames * count);
    channels.forEach((x, c) => { for (let i = 0; i < frames; i++) out[i * count + c] = x[i] * gain; });
    return out;
  }
  const out = new Int32Array(frames * count);
  channels.forEach((x, c) => {
    const noise = dither === "tpdf" ? ditherOf(ditherSeed, first + c) : () => 0;
    for (let i = 0; i < frames; i++) out[i * count + c] = Math.max(-full, Math.min(full - 1, even(x[i] * gain * full + noise(from + i))));
  });
  return out;
}

/** RIFF/WAVE with 16 or 24 bits, or with 32 bits of floating point. */
export function wavWriter({ sampleRate, channels, bitDepth, frames }: WriterOptions): Writer {
  const parts: Uint8Array<ArrayBuffer>[] = [wavHeader({ sampleRate, channels, frames, bitDepth })];
  return {
    write(samples) {
      if (bitDepth === 32) { parts.push(new Uint8Array(samples.buffer)); return; }
      const bytes = bitDepth / 8, out = new Uint8Array(samples.length * bytes);
      let at = 0;
      for (const n of samples) { out[at] = n; out[at + 1] = n >> 8; if (bytes === 3) out[at + 2] = n >> 16; at += bytes; }
      parts.push(out);
    },
    end: async () => new Blob(parts),
  };
}
