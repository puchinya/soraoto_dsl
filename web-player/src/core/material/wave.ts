// Reads the samples of a WAV, also of one with 64-bit sizes (spec §51.4), without having the whole file in memory.
export interface Wave { sampleRate: number; channels: number; /** 16 and 24 are integers, 32 are floats. */ bitDepth: 16 | 24 | 32; frames: number; read(): Promise<Int32Array<ArrayBuffer> | Float32Array<ArrayBuffer> | null> }

const PART = 1 << 16;
/** Null when the file is no WAV with a content that this can read. */
export async function openWave(file: Blob): Promise<Wave | null> {
  const bytes = async (at: number, n: number) => new DataView(await file.slice(at, at + n).arrayBuffer()), word = (v: DataView, at: number) => String.fromCharCode(...new Uint8Array(v.buffer, at, 4));
  const head = await bytes(0, 12);
  if (head.byteLength < 12 || !["RIFF", "RF64"].includes(word(head, 0)) || word(head, 8) !== "WAVE") return null;
  let wide: number | undefined, format: { tag: number; channels: number; sampleRate: number; align: number; bits: number } | undefined, data: { at: number; size: number } | undefined;
  for (let at = 12; at + 8 <= file.size && !data;) {
    const chunk = await bytes(at, 8), name = word(chunk, 0), size = chunk.getUint32(4, true), from = at + 8;
    if (name === "ds64" && size >= 16) wide = Number((await bytes(from, 16)).getBigUint64(8, true));
    else if (name === "fmt " && size >= 16) {
      const v = await bytes(from, Math.min(size, 40)), tag = v.getUint16(0, true);
      if (v.byteLength < 16 || (tag === 0xfffe && v.byteLength < 26)) return null;
      // An extensible format has its number at the start of its GUID.
      format = { tag: tag === 0xfffe ? v.getUint16(24, true) : tag, channels: v.getUint16(2, true), sampleRate: v.getUint32(4, true), align: v.getUint16(12, true), bits: v.getUint16(14, true) };
    } else if (name === "data") data = { at: from, size: size === 0xffffffff && wide !== undefined ? wide : size };
    at = from + size + (size & 1);
  }
  if (!format || !data) return null;
  const { tag, channels, sampleRate, align } = format, width = align / channels, whole = tag === 1;
  if (!channels || !(whole ? [1, 2, 3, 4] : tag === 3 ? [4, 8] : []).includes(width) || format.bits > width * 8) return null;
  // A writer that was stopped leaves a wrong size behind.
  const frames = Math.floor(Math.min(data.size || Infinity, file.size - data.at) / align), first = data.at, float = !whole || width === 4;
  let done = 0;
  return {
    sampleRate, channels, bitDepth: float ? 32 : width === 3 ? 24 : 16, frames,
    async read() {
      const count = Math.min(PART, frames - done), n = count * channels;
      if (count <= 0) return null;
      const v = await bytes(first + done * align, count * align);
      done += count;
      if (!float) { const out = new Int32Array(n); for (let i = 0; i < n; i++) out[i] = width === 1 ? (v.getUint8(i) - 128) << 8 : width === 2 ? v.getInt16(i * 2, true) : (v.getUint8(i * 3) | (v.getInt16(i * 3 + 1, true) << 8)); return out; }
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = whole ? v.getInt32(i * 4, true) / 2 ** 31 : width === 4 ? v.getFloat32(i * 4, true) : v.getFloat64(i * 8, true);
      return out;
    },
  };
}
