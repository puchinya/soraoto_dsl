import type { Sound } from "./player.ts";

/** RIFF/WAVE with 16 or 24 bits. `normalize` raises nothing, but keeps the peak below full scale. */
export function encodeWav(sound: Sound, bitDepth: 16 | 24 = 24, normalize = false) {
  const channels = Array.from({ length: Math.min(2, sound.numberOfChannels || 1) }, (_, c) => sound.getChannelData(c)), frames = sound.length;
  let peak = 0;
  if (normalize) for (const x of channels) for (const v of x) peak = Math.max(peak, Math.abs(v));
  const scale = normalize && peak > 1e-9 ? Math.min(1, 0.999 / peak) : 1;
  const bytes = bitDepth / 8, block = channels.length * bytes, size = frames * block, out = new Uint8Array(44 + size), v = new DataView(out.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, 36 + size, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels.length, true); v.setUint32(24, sound.sampleRate, true);
  v.setUint32(28, sound.sampleRate * block, true); v.setUint16(32, block, true); v.setUint16(34, bitDepth, true); text(36, "data"); v.setUint32(40, size, true);
  let at = 44;
  for (let i = 0; i < frames; i++) for (const data of channels) {
    const x = Math.max(-1, Math.min(1, data[i] * scale));
    if (bitDepth === 16) v.setInt16(at, Math.round(x * (x < 0 ? 32768 : 32767)), true);
    else { const n = Math.round(x * (x < 0 ? 8388608 : 8388607)); out[at] = n; out[at + 1] = n >> 8; out[at + 2] = n >> 16; }
    at += bytes;
  }
  return out;
}
