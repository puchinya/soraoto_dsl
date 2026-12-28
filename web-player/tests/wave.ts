// WAV files of all kinds for the tests, with samples that are computed.
export interface WaveOptions { kind: "u8" | "s16" | "s24" | "s32" | "f32" | "f64"; channels: number; frames: number; sampleRate: number; value(frame: number, channel: number): number; rf64?: boolean }
export function waveOf({ kind, channels, frames, sampleRate, value, rf64 = false }: WaveOptions): Blob {
  const width = { u8: 1, s16: 2, s24: 3, s32: 4, f32: 4, f64: 8 }[kind], align = width * channels, size = frames * align, wide = rf64 ? 36 : 0, head = 12 + wide + 8 + 40 + 8 + 4 + 8, v = new DataView(new ArrayBuffer(head + size));
  let at = 0;
  const word = (s: string) => { for (const c of s) v.setUint8(at++, c.charCodeAt(0)); }, u32 = (n: number) => { v.setUint32(at, n, true); at += 4; }, u16 = (n: number) => { v.setUint16(at, n, true); at += 2; }, u64 = (n: number) => { v.setBigUint64(at, BigInt(n), true); at += 8; };
  word(rf64 ? "RF64" : "RIFF"); u32(rf64 ? 0xffffffff : head + size - 8); word("WAVE");
  if (rf64) { word("ds64"); u32(28); u64(head + size - 8); u64(size); u64(frames); u32(0); }
  // The number of the format is in the GUID.
  word("fmt "); u32(40); u16(0xfffe); u16(channels); u32(sampleRate); u32(sampleRate * align); u16(align); u16(width * 8); u16(22); u16(width * 8); u32(channels === 1 ? 4 : 3); u16(kind[0] === "f" ? 3 : 1); u16(0); u32(0x00100000); u32(0xaa000080); u32(0x719b3800);
  word("LIST"); u32(4); word("INFO"); word("data"); u32(rf64 ? 0xffffffff : size);
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++, at += width) {
    const x = value(i, c);
    if (kind === "f32") v.setFloat32(at, x, true); else if (kind === "f64") v.setFloat64(at, x, true);
    else if (kind === "u8") v.setUint8(at, Math.round(x * 127) + 128); else if (kind === "s16") v.setInt16(at, Math.round(x * 32767), true); else if (kind === "s32") v.setInt32(at, Math.round(x * (2 ** 31 - 1)), true);
    else { const n = Math.round(x * 8388607); v.setUint8(at, n & 255); v.setInt16(at + 1, n >> 8, true); }
  }
  return new Blob([v.buffer]);
}
