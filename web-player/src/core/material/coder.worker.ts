// The thread that converts and decodes audio files.
import { Codec } from "soraoto-wasm-codecs";
import flac from "soraoto-wasm-codecs/flac.wasm?url";
import wavpack from "soraoto-wasm-codecs/wavpack.wasm?url";
import { type Coded, type Fault, Refusal, decode, take } from "./coder.ts";

export type ToCoder = { id: number; body: Blob } & ({ do: "take" } | { do: "decode"; rate: number });
export type FromCoder = { id: number } & ({ value: unknown } | { error: string; fault?: Fault; values?: Record<string, number> });

const URLS = { flac, wavpack }, codecs = new Map<Coded, Promise<WebAssembly.Module>>();
/** Each file has a codec of its own, so that none is left with the memory of the largest one, or broken by a bad one. */
const codecOf = async (name: Coded) => { let got = codecs.get(name); if (!got) { codecs.set(name, got = WebAssembly.compileStreaming(fetch(URLS[name]))); got.catch(() => codecs.delete(name)); } return new Codec(await got); };
/** One after the other, as each may need much memory. */
let last: Promise<unknown> = Promise.resolve();
addEventListener("message", ({ data }: MessageEvent<ToCoder>) => {
  last = last.then((): Promise<unknown> => (data.do === "take" ? take(data.body, codecOf) : decode(data.body, data.rate, codecOf))).then(
    (value) => postMessage({ id: data.id, value } satisfies FromCoder),
    (e: Error) => postMessage({ id: data.id, error: e.message, ...(e instanceof Refusal && { fault: e.fault, values: e.values }) } satisfies FromCoder));
});
