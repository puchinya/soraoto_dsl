// Reads files of Ogg Opus that a sound server sends (spec §71.5).
import { Codec, Decoder } from "soraoto-wasm-codecs";
import url from "soraoto-wasm-codecs/opus.wasm?url";

export type ToReader = { id: number; file: Uint8Array };
export type FromReader = { id: number } & ({ channels: Float32Array[] } | { error: string });

let codec: Promise<Codec> | undefined;
const codecOf = () => { codec ??= WebAssembly.compileStreaming(fetch(url)).then((m) => new Codec(m)); codec.catch(() => { codec = undefined; }); return codec; };
async function read(file: Uint8Array): Promise<Float32Array<ArrayBuffer>[]> {
  const decoder = new Decoder(await codecOf(), file), parts: Float32Array[] = [], { channels } = decoder.info;
  try { for (let part; (part = decoder.read()); ) parts.push(part as Float32Array); } finally { decoder.close(); }
  const length = parts.reduce((n, p) => n + p.length, 0) / channels, out = Array.from({ length: channels }, () => new Float32Array(length));
  let at = 0;
  for (const p of parts) { for (let i = 0; i < p.length; i++) out[i % channels][at + Math.floor(i / channels)] = p[i]; at += p.length / channels; }
  return out;
}
const say = (m: FromReader, transfer: Transferable[] = []) => (postMessage as (m: unknown, transfer: Transferable[]) => void)(m, transfer);
addEventListener("message", ({ data: { id, file } }: MessageEvent<ToReader>) => { read(file).then((channels) => say({ id, channels }, channels.map((c) => c.buffer)), (e: Error) => { codec = undefined; say({ id, error: e.message }); }); });
