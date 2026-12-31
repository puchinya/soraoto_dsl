// Takes audio files into a song and decodes them for the engine. It runs in a worker, and in tests without one.
import { type Codec, Decoder, Encoder, type Samples } from "soraoto-wasm-codecs";
import type { AudioChange } from "../../../../engine/compiler/plan.ts";
import { Pieces } from "../../../../engine/host/pcm.ts";
import { changed, partOf } from "./change.ts";
import { type Onsets, OnsetFinder } from "./onsets.ts";
import { Resampler } from "./resample.ts";
import { openWave } from "./wave.ts";

/** Bytes of one file, after a WAV became a WavPack. */
export const MOST_FILE = 50_000_000;
/** What is wrong with a file. The screen has a text for each. */
export type Fault = "format" | "broken" | "empty" | "channels" | "rate" | "size";
export class Refusal extends Error {
  readonly fault: Fault; readonly values: Record<string, number>;
  constructor(fault: Fault, values: Record<string, number> = {}) { super(fault); this.fault = fault; this.values = values; }
}
export type Coded = "flac" | "wavpack";
export type CodecOf = (name: Coded) => Promise<Codec>;
export interface Info { sampleRate: number; channels: number; frames: number }
export interface Taken extends Info { body: Blob; extension: "wv" | "flac" }

interface Opened { info: { sampleRate: number; channels: number; bitDepth: number }; read(): Samples | null; close(): void }
async function openCoded(file: Blob, codecOf: CodecOf): Promise<(Opened & { extension: Taken["extension"] }) | null> {
  const start = new TextDecoder("latin1").decode(await file.slice(0, 4).arrayBuffer()), name: Coded | null = start === "fLaC" ? "flac" : start === "wvpk" ? "wavpack" : null;
  if (!name) return null;
  if (file.size > MOST_FILE) throw new Refusal("size", { size: file.size, most: MOST_FILE });
  const codec = await codecOf(name);
  try { const d = new Decoder(codec, new Uint8Array(await file.arrayBuffer())); return { info: d.info, read: () => d.read(), close: () => d.close(), extension: name === "flac" ? "flac" : "wv" }; }
  catch { throw new Refusal("broken"); }
}
const checked = ({ sampleRate, channels }: Omit<Info, "frames">) => {
  if (channels < 1 || channels > 2) throw new Refusal("channels", { channels });
  if (!(sampleRate >= 8000 && sampleRate <= 192000)) throw new Refusal("rate", { rate: sampleRate });
};

/** A WAV becomes a WavPack with the same samples. FLAC and WavPack stay as they are, and are read once to see that they are whole. */
export async function take(file: Blob, codecOf: CodecOf): Promise<Taken> {
  const coded = await openCoded(file, codecOf);
  if (coded) {
    try {
      const { sampleRate, channels } = coded.info;
      checked(coded.info);
      let frames = 0;
      try { for (let x; (x = coded.read());) frames += x.length / channels; } catch { throw new Refusal("broken"); }
      if (!frames) throw new Refusal("empty");
      return { body: file, extension: coded.extension, sampleRate, channels, frames };
    } finally { coded.close(); }
  }
  const wave = await openWave(file);
  if (!wave) throw new Refusal("format");
  checked(wave);
  const { sampleRate, channels, bitDepth, frames } = wave, parts: Uint8Array<ArrayBuffer>[] = [];
  if (!frames) throw new Refusal("empty");
  let size = 0;
  const encoder = new Encoder(await codecOf("wavpack"), { sampleRate, channels, bitDepth, frames }, (bytes, at) => {
    if (at !== size) throw new Error("the codec does not write in order");
    size += bytes.length;
    // What is too large is only counted, to tell its size.
    if (size > MOST_FILE) parts.length = 0; else parts.push(bytes);
  });
  try { for (let x; (x = await wave.read());) encoder.encode(x); encoder.end(); } finally { encoder.close(); }
  if (size > MOST_FILE) throw new Refusal("size", { size, most: MOST_FILE });
  return { body: new Blob(parts), extension: "wv", sampleRate, channels, frames };
}

/** The lowest and the highest sample of each `STEP` frames, by channel. The screen draws them, and an edit finds what is loud in them. */
export interface Peaks { rate: number; step: number; channels: { low: Float32Array<ArrayBuffer>; high: Float32Array<ArrayBuffer> }[] }
const STEP = 64;
export async function peaks(file: Blob, frames: number, codecOf: CodecOf): Promise<Peaks> {
  const coded = await openCoded(file, codecOf);
  if (!coded) throw new Refusal("format");
  try {
    const { sampleRate, channels, bitDepth } = coded.info, size = Math.ceil(frames / STEP), out = Array.from({ length: channels }, () => ({ low: new Float32Array(size), high: new Float32Array(size) }));
    let at = 0;
    for (let x; (x = coded.read());) {
      const unit = x instanceof Float32Array ? 1 : 2 ** (1 - bitDepth), count = x.length / channels;
      for (let c = 0; c < channels; c++) { const { low, high } = out[c]; for (let i = 0; i < count; i++) { const v = x[i * channels + c] * unit, k = Math.floor((at + i) / STEP); if (v < low[k]) low[k] = v; else if (v > high[k]) high[k] = v; } }
      at += count;
    }
    return { rate: sampleRate, step: STEP, channels: out };
  } catch { throw new Refusal("broken"); } finally { coded.close(); }
}

/** Where sounds begin in a file. An edit splits a clip there. */
export async function onsets(file: Blob, codecOf: CodecOf): Promise<Onsets> {
  const coded = await openCoded(file, codecOf);
  if (!coded) throw new Refusal("format");
  try {
    const { sampleRate, channels, bitDepth } = coded.info, finder = new OnsetFinder(sampleRate, channels);
    for (let x; (x = coded.read());) { const block = x, unit = x instanceof Float32Array ? 1 : 2 ** (1 - bitDepth); finder.add(block.length / channels, (i, c) => block[i * channels + c] * unit); }
    return finder.end();
  } catch { throw new Refusal("broken"); } finally { coded.close(); }
}

/** The samples of a file of a song at the rate of the engine, as `AudioFile` has them. */
export async function decode(file: Blob, rate: number, codecOf: CodecOf, made?: { change: AudioChange; stretch: () => Promise<WebAssembly.Module> }): Promise<{ body: Blob; channels: 1 | 2; frames: number }> {
  const coded = await openCoded(file, codecOf);
  if (!coded) throw new Refusal("format");
  /** The samples that a change needs, and how many of the file came so far. */
  const [from, to] = made ? partOf(made.change, rate) : [0, 0];
  let part: Float32Array[] | undefined, came = 0;
  try {
    checked(coded.info);
    const { sampleRate, channels, bitDepth } = coded.info, pieces = new Pieces(channels), change = sampleRate === rate ? null : new Resampler(channels, sampleRate, rate);
    if (made) part = Array.from({ length: channels }, () => new Float32Array(to - from));
    const add = (block: Float32Array[]) => {
      if (!part) return pieces.add(block);
      const count = block[0].length, a = Math.max(0, from - came), b = Math.min(count, to - came);
      if (b > a) block.forEach((c, i) => part![i].set(c.subarray(a, b), came + a - from));
      came += count;
    };
    for (let x; (!part || came < to) && (x = coded.read());) {
      const count = x.length / channels, float = x instanceof Float32Array, unit = float ? 1 : 2 ** (1 - bitDepth), block = Array.from({ length: channels }, () => new Float32Array(count));
      // A value that is no number would never leave the engine again.
      for (let c = 0; c < channels; c++) for (let i = 0; i < count; i++) { const v = x[i * channels + c] * unit; block[c][i] = float && !Number.isFinite(v) ? 0 : v; }
      add(change ? change.add(block) : block);
    }
    if (change && (!part || came < to)) add(change.end());
    if (!part) return { body: pieces.end(), channels: channels as 1 | 2, frames: pieces.frames };
  } catch (e) { throw e instanceof Refusal ? e : new Refusal("broken"); } finally { coded.close(); }
  return { ...changed(part!, made!.change, rate, await made!.stretch()), channels: part!.length as 1 | 2 };
}
