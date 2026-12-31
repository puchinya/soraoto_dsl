// The thread that converts and decodes audio files.
import { Codec } from "soraoto-wasm-codecs";
import flac from "soraoto-wasm-codecs/flac.wasm?url";
import wavpack from "soraoto-wasm-codecs/wavpack.wasm?url";
import stretch from "soraoto-wasm-external-libs/stretch.wasm?url";
import type { AudioChange } from "../../../../engine/compiler/plan.ts";
import { type Coded, type Fault, Refusal, decode, onsets, peaks, take } from "./coder.ts";

export type ToCoder = { id: number; body: Blob } & ({ do: "take" } | { do: "onsets" } | { do: "decode"; rate: number; change?: AudioChange } | { do: "peaks"; frames: number });
export type FromCoder = { id: number } & ({ value: unknown } | { error: string; fault?: Fault; values?: Record<string, number> });

const URLS = { flac, wavpack, stretch }, modules = new Map<keyof typeof URLS, Promise<WebAssembly.Module>>();
const moduleOf = (name: keyof typeof URLS) => { let got = modules.get(name); if (!got) { modules.set(name, got = WebAssembly.compileStreaming(fetch(URLS[name]))); got.catch(() => modules.delete(name)); } return got; };
/** Each file has a codec of its own, so that none is left with the memory of the largest one, or broken by a bad one. */
const codecOf = async (name: Coded) => new Codec(await moduleOf(name));
/** One after the other, as each may need much memory. */
let last: Promise<unknown> = Promise.resolve();
addEventListener("message", ({ data }: MessageEvent<ToCoder>) => {
  last = last.then((): Promise<unknown> => (data.do === "take" ? take(data.body, codecOf) : data.do === "onsets" ? onsets(data.body, codecOf) : data.do === "peaks" ? peaks(data.body, data.frames, codecOf) : decode(data.body, data.rate, codecOf, data.change && { change: data.change, stretch: () => moduleOf("stretch") }))).then(
    (value) => postMessage({ id: data.id, value } satisfies FromCoder),
    (e: Error) => postMessage({ id: data.id, error: e.message, ...(e instanceof Refusal && { fault: e.fault, values: e.values }) } satisfies FromCoder));
});
