// Audio files on their way into a song and to the engine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Codec, Encoder } from "soraoto-wasm-codecs";
import { PIECE } from "../../engine/host/pcm.ts";
import { type Coded, MOST_FILE, Refusal, decode, take } from "../src/core/material/coder.ts";
import { Resampler } from "../src/core/material/resample.ts";
import { waveOf } from "./wave.ts";

const require = createRequire(import.meta.url), codecOf = async (name: Coded | "opus") => new Codec(new WebAssembly.Module(readFileSync(require.resolve(`soraoto-wasm-codecs/${name}.wasm`))));
/** The channels of a decoded file. */
async function channelsOf({ body, channels, frames }: Awaited<ReturnType<typeof decode>>) {
  const all = new Float32Array(await body.arrayBuffer()), out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let at = 0; at < frames; at += PIECE) { const n = Math.min(PIECE, frames - at); out.forEach((c, i) => c.set(all.subarray(at * channels + i * n, at * channels + (i + 1) * n), at)); }
  return out;
}
const refused = (fault: string) => (e: unknown) => e instanceof Refusal && e.fault === fault;

test("a WAV of any kind becomes a WavPack with the same samples", async () => {
  const frames = 70_001, value = (i: number, c: number) => Math.sin(i * 0.01 * (c + 1)) * 0.7;
  for (const [kind, most] of [["u8", 128], ["s16", 32768], ["s24", 8388608], ["s32", 2 ** 31], ["f32", 0], ["f64", 0]] as const) for (const channels of [1, 2]) for (const rf64 of [false, true]) {
    const made = await take(waveOf({ kind, channels, frames, sampleRate: 48000, value, rf64 }), codecOf), got = await channelsOf(await decode(made.body, 48000, codecOf));
    assert.deepEqual([made.extension, made.channels, made.frames, made.sampleRate, got.length], ["wv", channels, frames, 48000, channels]);
    for (let c = 0; c < channels; c++) for (let i = 0; i < frames; i += 7) assert.equal(got[c][i] + 0, Math.fround(most ? Math.round(value(i, c) * (most - 1)) / most : value(i, c)) + 0, `${kind} ${channels} ${i}`);
  }
});

test("FLAC and WavPack stay the same file", async () => {
  for (const name of ["flac", "wavpack"] as const) {
    const parts: { at: number; bytes: Uint8Array }[] = [], samples = Int32Array.from({ length: 10_000 }, (_, i) => Math.round(20_000 * Math.sin(i / 9))), encoder = new Encoder(await codecOf(name), { sampleRate: 44100, channels: 2, bitDepth: 16, frames: 5000 }, (bytes, at) => parts.push({ at, bytes }));
    encoder.encode(samples); encoder.end(); encoder.close();
    const bytes = new Uint8Array(Math.max(...parts.map((p) => p.at + p.bytes.length)));
    for (const p of parts) bytes.set(p.bytes, p.at);
    const file = new Blob([bytes]), made = await take(file, codecOf);
    assert.equal(made.body, file);
    assert.deepEqual([made.extension, made.sampleRate, made.channels, made.frames], [name === "flac" ? "flac" : "wv", 44100, 2, 5000]);
    assert.equal((await channelsOf(await decode(file, 44100, codecOf)))[1][77], samples[155] / 32768);
    // Half of a file is not one.
    await assert.rejects(take(file.slice(0, 60), codecOf), refused("broken"));
  }
});

test("other files are refused with the reason", async () => {
  const wave = (more: object) => waveOf({ kind: "s16", channels: 1, frames: 10, sampleRate: 48000, value: () => 0, ...more });
  for (const [file, fault] of [[new Blob(["ID3 and more bytes"]), "format"], [new Blob([]), "format"], [wave({ channels: 3 }), "channels"], [wave({ sampleRate: 4000 }), "rate"], [wave({ frames: 0 }), "empty"], [new Blob(["fLaC", new Uint8Array(MOST_FILE)]), "size"]] as const) await assert.rejects(take(file, codecOf), refused(fault));
  // Noise does not get smaller, so this one is too large also as a WavPack.
  let seed = 1;
  const noise = () => { seed = Math.imul(seed, 48271) >>> 0; return seed / 2 ** 31 - 1; };
  await assert.rejects(take(waveOf({ kind: "s24", channels: 2, frames: 8_500_000, sampleRate: 48000, value: noise }), codecOf), (e) => refused("size")(e) && (e as Refusal).values.size > MOST_FILE);
});

test("another rate keeps the sound, its place and its length, however it comes", () => {
  for (const [from, to] of [[44100, 48000], [48000, 44100], [96000, 48000], [22050, 48000], [8000, 192000]]) {
    const frames = 30_000, hz = 1000, x = Float32Array.from({ length: frames }, (_, i) => Math.sin((2 * Math.PI * hz * i) / from));
    const run = (size: number) => { const r = new Resampler(1, from, to), out: number[] = []; for (let at = 0; at < frames; at += size) for (const v of r.add([x.subarray(at, at + size)])[0]) out.push(v); for (const v of r.end()[0]) out.push(v); return out; };
    const whole = run(frames), parts = run(777);
    assert.equal(whole.length, Resampler.length(frames, from, to));
    assert.deepEqual(parts, whole);
    let worst = 0;
    for (let i = Math.ceil(to / 100); i < whole.length - to / 100; i++) worst = Math.max(worst, Math.abs(whole[i] - Math.sin((2 * Math.PI * hz * i) / to)));
    assert(worst < 2e-4, `${from} to ${to}: ${worst}`);
  }
  // What the new rate cannot have is gone and does not come back at another pitch.
  const high = new Resampler(1, 96000, 44100), y = high.add([Float32Array.from({ length: 50_000 }, (_, i) => Math.sin((2 * Math.PI * 30_000 * i) / 96000))])[0];
  assert(y.subarray(500).every((v) => Math.abs(v) < 2e-4));
});
