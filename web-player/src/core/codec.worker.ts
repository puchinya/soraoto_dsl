// Encodes with the codecs that a browser may lack, each a module of its own that is fetched when it is first needed.
import { Codec, Encoder } from "soraoto-wasm-codecs";
import flac from "soraoto-wasm-codecs/flac.wasm?url";
import opus from "soraoto-wasm-codecs/opus.wasm?url";
import wavpack from "soraoto-wasm-codecs/wavpack.wasm?url";
import { BITRATE, type FileFormat, type Samples, type WriterOptions } from "./formats.ts";

type Coded = Exclude<FileFormat, "wav">;
export type ToCodec = { id: number } & ({ format: Coded; options: WriterOptions } | { samples: Samples } | { end: true });
/** An answer to each message with samples, and one to the end. */
export type FromCodec = { id: number } & ({ took: true } | { body: Blob } | { error: string });

const URLS: Record<Coded, string> = { flac, wavpack, opus }, codecs = new Map<Coded, Promise<Codec>>();
/** All files of a format share one, and its memory. */
const codecOf = (format: Coded) => { const got = codecs.get(format) ?? WebAssembly.compileStreaming(fetch(URLS[format])).then((m) => new Codec(m)); codecs.set(format, got); return got; };
interface File { encoder: Encoder; parts: { at: number; bytes: Uint8Array<ArrayBuffer> }[] }
async function open(format: Coded, { sampleRate, channels, bitDepth, frames, tags, bitrate = BITRATE }: WriterOptions): Promise<File> {
  const parts: File["parts"] = [];
  let end = 0;
  const encoder = new Encoder(await codecOf(format), { sampleRate, channels, bitDepth: bitDepth as 16, frames, tags, ...(format === "opus" && { bitrate }) }, (bytes, at) => {
    if (at === end) { parts.push({ at, bytes }); end += bytes.length; return; }
    // The head is written again once everything is known.
    for (const p of parts) { if (p.at >= at + bytes.length) break; for (let i = Math.max(at, p.at); i < Math.min(at + bytes.length, p.at + p.bytes.length); i++) p.bytes[i - p.at] = bytes[i - at]; }
  });
  return { encoder, parts };
}

const files = new Map<number, Promise<File>>(), say = (m: FromCodec) => postMessage(m);
addEventListener("message", ({ data }: MessageEvent<ToCodec>) => {
  const { id } = data;
  if ("format" in data) { const file = open(data.format, data.options); file.catch(() => {}); files.set(id, file); return; }
  const file = files.get(id)!.then((f) => { if ("samples" in data) f.encoder.encode(data.samples); else { f.encoder.end(); f.encoder.close(); } return f; });
  files.set(id, file);
  if ("samples" in data) file.then(() => say({ id, took: true }), () => say({ id, took: true }));
  else file.then(({ parts }) => say({ id, body: new Blob(parts.map((p) => p.bytes)) }), (e: Error) => say({ id, error: e.message })).finally(() => files.delete(id));
});
