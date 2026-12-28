import type { Render } from "../../../engine/compiler/song.ts";
import type { Sound } from "./player.ts";

export const channelsOf = (sound: Sound) => Array.from({ length: Math.min(2, sound.numberOfChannels || 1) }, (_, c) => sound.getChannelData(c));

/** The gain that `normalize` asks for (spec §52.3). */
export function gainOf(channels: Float32Array[], normalize: Render["normalize"]) {
  if (normalize === "off") return 1;
  let peak = 0;
  for (const x of channels) for (const v of x) peak = Math.max(peak, Math.abs(v));
  return normalize === "on" ? (peak ? 10 ** (-1 / 20) / peak : 1) : 1 / Math.max(1, peak);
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

export type WavOptions = { bitDepth: 16 | 24 } & Pick<Render, "normalize" | "dither" | "ditherSeed">;

/** RIFF/WAVE with 16 or 24 bits. */
export function encodeWav(sound: Sound, { bitDepth, normalize, dither, ditherSeed }: WavOptions) {
  const channels = channelsOf(sound), frames = sound.length, gain = gainOf(channels, normalize), noises = channels.map((_, c) => (dither === "tpdf" ? ditherOf(ditherSeed, c) : () => 0));
  const bytes = bitDepth / 8, block = channels.length * bytes, size = frames * block, out = new Uint8Array(44 + size), v = new DataView(out.buffer), full = 2 ** (bitDepth - 1);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, 36 + size, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels.length, true); v.setUint32(24, sound.sampleRate, true);
  v.setUint32(28, sound.sampleRate * block, true); v.setUint16(32, block, true); v.setUint16(34, bitDepth, true); text(36, "data"); v.setUint32(40, size, true);
  let at = 44;
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels.length; c++) {
    const n = Math.max(-full, Math.min(full - 1, even(channels[c][i] * gain * full + noises[c](i))));
    if (bitDepth === 16) v.setInt16(at, n, true);
    else { out[at] = n; out[at + 1] = n >> 8; out[at + 2] = n >> 16; }
    at += bytes;
  }
  return out;
}
