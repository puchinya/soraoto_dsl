// Audio files on their way into a song and to the engine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Codec, Encoder } from "soraoto-wasm-codecs";
import { compile } from "../../engine/compiler/index.ts";
import { type AudioChange, buildPlan } from "../../engine/compiler/plan.ts";
import { PIECE } from "../../engine/host/pcm.ts";
import { catalog } from "../scripts/songs.ts";
import type { Library } from "../src/core/library.ts";
import { framesOf } from "../src/core/material/change.ts";
import { type Coded, MOST_FILE, Refusal, decode, peaks, take } from "../src/core/material/coder.ts";
import { Materials } from "../src/core/material/materials.ts";
import { Resampler } from "../src/core/material/resample.ts";
import type { Bodies } from "../src/core/plugin/bodies.ts";
import { secondsAt } from "../src/core/timing.ts";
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

const RATE = 48000, stretch = new WebAssembly.Module(readFileSync(require.resolve("soraoto-wasm-external-libs/stretch.wasm")));
const plain = { from: 0, to: 1, reverse: false, loop: null, seconds: 1, map: [[0, 0], [1, 1]], transpose: 0, formant: 0 } satisfies AudioChange;
/** What becomes of a sound of which `value` tells each sample. */
async function madeOf(value: (i: number, c: number) => number, more: Partial<AudioChange>, { channels = 1, seconds = 1, sampleRate = RATE } = {}) {
  const change = { ...plain, ...more }, wave = await take(waveOf({ kind: "f32", channels, frames: Math.round(seconds * sampleRate), sampleRate, value }), codecOf);
  const made = await decode(wave.body, RATE, codecOf, { change, stretch: async () => stretch });
  assert.deepEqual([made.channels, made.frames, made.body.size], [channels, framesOf(change, RATE), made.frames * channels * 4]);
  return channelsOf(made);
}
const near = (got: Float32Array, want: (i: number) => number) => { let worst = 0; got.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - want(i))); }); assert(worst < 1e-5, `${worst}`); };

test("the part, the direction and the loop of a clip come before its change", async () => {
  const value = (i: number, c: number) => Math.sin(i * 0.013 * (c + 1)) * 0.5, at = (i: number) => value(i, 0);
  // Half a second to a second, from its end.
  const [left, right] = await madeOf(value, { from: 0.5, reverse: true, seconds: 0.5, map: [[0, 0], [0.5, 0.5]] }, { channels: 2 });
  near(left, (i) => value(47999 - i, 0)); near(right, (i) => value(47999 - i, 1));
  // Cut by the length of the clip, from the front and from the back.
  near((await madeOf(value, { seconds: 0.25, map: [[0, 0], [0.25, 0.25]] }))[0], at);
  near((await madeOf(value, { reverse: true, seconds: 0.25, map: [[0, 0], [0.25, 0.25]] }))[0], (i) => at(47999 - i));
  // 0.1 s, then three times 0.2 s with a crossfade of 0.05 s, and the rest.
  const [size, fade] = [9600, 2400], looped = (read: (i: number) => number, a: number) => (i: number) => {
    const b = a + size;
    if (i < b) return read(i);
    if (i >= a + 3 * size) return read(i - 2 * size);
    const phase = (i - a) % size, u = (Math.PI / 2) * (phase / fade);
    return phase < fade ? read(a + phase) * Math.sin(u) + read(b + phase) * Math.cos(u) : read(a + phase);
  };
  const loop = { loop: [0.1, 0.3, 3, 0.05], seconds: 1.4, map: [[0, 0], [1.4, 1.4]] } satisfies Partial<AudioChange>;
  near((await madeOf(value, loop))[0], looped(at, 4800));
  near((await madeOf(value, { ...loop, reverse: true }))[0], looped((i) => at(47999 - i), 33600));
});

test("a clip gets longer, higher or lower, also from another rate", async () => {
  /** Hertz of a tone, from its zero crossings away from the ends. */
  const pitch = (x: Float32Array) => { const s = x.subarray(9600, x.length - 9600), ups: number[] = []; for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) ups.push(i - s[i] / (s[i] - s[i - 1])); return ((ups.length - 1) * RATE) / (ups.at(-1)! - ups[0]); };
  const tone = (rate: number) => (i: number) => Math.sin((2 * Math.PI * 440 * i) / rate) * 0.5;
  for (const [more, hz, sampleRate] of [[{ seconds: 1.5, map: [[0, 0], [1.5, 1]] }, 440, 48000], [{ seconds: 0.6, map: [[0, 0], [0.6, 1]] }, 440, 44100], [{ transpose: 3 }, 440 * 2 ** 0.25, 48000], [{ transpose: -12 }, 220, 44100]] as [Partial<AudioChange>, number, number][]) {
    const got = pitch((await madeOf(tone(sampleRate), more, { sampleRate }))[0]);
    assert(Math.abs(1200 * Math.log2(got / hz)) < 2, `${got} is not ${hz}`);
  }
});

test("the beats of a file fall on the beats of a song whose tempo changes", async () => {
  // A click each half of a second is a beat at 120. The song goes from 100 up to 150 and then stays at 90.
  const info = { sha256: "a", sampleRate: RATE, channels: 1, frames: 8 * RATE }, { song, diagnostics } = compile('tempo: 100 track V { } section A 4 { tempo { 100 -> 150 | % | 90 | % | } V { audio { 1.1 "a.wv" { source_tempo: 120 } } } }', { catalog, audio: () => info });
  assert.deepEqual(diagnostics, []);
  const { audio: [{ change }], problems } = buildPlan(song, Object.values(catalog));
  assert.deepEqual(problems, []);
  const [x] = await madeOf((i) => { const t = i % 24000; return t < 200 ? Math.sin(t * 0.4) * Math.exp(-t / 40) : 0; }, change!, { seconds: 8 });
  for (let beat = 1; beat < 16; beat++) {
    const at = Math.round(secondsAt(song, beat) * RATE), from = at - 4800, near = x.subarray(from, at + 4800);
    let top = 0; near.forEach((v, i) => { if (Math.abs(v) > Math.abs(near[top])) top = i; });
    assert(Math.abs(from + top - at) < 0.006 * RATE, `beat ${beat} is ${((from + top - at) / RATE * 1000).toFixed(1)} ms off`);
  }
});

test("the sounds of a warped clip fall on their beats", async () => {
  // Clicks beside the beats, which markers put there.
  const places = [0.53, 0.94, 1.55, 2.08, 2.46, 3.1], info = { sha256: "a", sampleRate: RATE, channels: 1, frames: 4 * RATE };
  for (const more of ["", "reverse: true"]) {
    const file = (s: number) => (more ? 4 - s : s), { song, diagnostics } = compile(`tempo: 120 track V { } section A 4 { V { audio { 1.1 "a.wv" { ${more} warp { ${places.map((s, i) => `${+file(s).toFixed(6)}s: ${i + 1}/4`).join("  ")}  ${file(4)}s: 8/4 } } } } }`, { catalog, audio: () => info });
    assert.deepEqual(diagnostics, []);
    const { audio: [{ change }], problems } = buildPlan(song, Object.values(catalog)); assert.deepEqual(problems, []);
    // The same to both sides, so that its middle is where it is.
    const [x] = await madeOf((i) => { let v = 0; for (const s of places) { const t = i - file(s) * RATE; if (Math.abs(t) < 200) v += Math.cos(t * 0.4) * Math.exp(-Math.abs(t) / 40); } return v; }, change!, { seconds: 4 });
    places.forEach((_, i) => { const at = (i + 1) * 0.5 * RATE, near = x.subarray(at - 4800, at + 4800); let top = 0; near.forEach((v, k) => { if (Math.abs(v) > Math.abs(near[top])) top = k; }); assert(Math.abs(top - 4800) < 0.0005 * RATE, `${more} beat ${i + 1} is ${top - 4800} samples off`); });
  }
});

test("equal changes of a file are one sound", async () => {
  const asked: unknown[] = [], blob = new Blob(["x"]), coder = { take: async () => { throw new Error(); }, decode: async (_: Blob, rate: number, change?: AudioChange) => { asked.push([rate, change?.transpose]); return { body: blob, channels: 1 as const, frames: 1 }; }, peaks: async () => { throw new Error(); }, onsets: async () => { throw new Error(); } };
  const m = new Materials({ listen() {} } as unknown as Library, { listen() {}, get: async () => blob } as unknown as Bodies, coder, () => {}), one = { sha256: "a", sampleRate: 44100, channels: 1, frames: 44100, path: "a.wv" }, high = { ...one, change: { ...plain, transpose: 2, seconds: 1.5 } };
  const first = m.sounds([one, high], RATE);
  assert.deepEqual(first.map((a) => a.frames), [48000, 72000]);
  assert.notEqual(first[0].id, first[1].id);
  await Promise.all(first.map((a) => a.body()));
  // An edit elsewhere asks for them again.
  const again = m.sounds([one, { ...high, change: { ...high.change } }], RATE);
  assert.deepEqual(again.map((a) => a.id), first.map((a) => a.id));
  await Promise.all(again.map((a) => a.body()));
  assert.deepEqual(asked, [[RATE, undefined], [RATE, 2]]);
});

test("the levels of a file are taken once, until others came", async () => {
  const wave = await take(waveOf({ kind: "s16", channels: 2, frames: 1000, sampleRate: 44100, value: (i, c) => (c ? -0.25 : i >= 640 && i < 704 ? 0.5 : 0) }), codecOf), got = await peaks(wave.body, 1000, codecOf);
  assert.deepEqual([got.rate, got.step, got.channels.length, got.channels[0].high.length], [44100, 64, 2, 16]);
  assert.deepEqual(got.channels[0].high.findIndex((v) => v > 0.49), 10); assert.equal(got.channels[0].high.filter((v) => v > 0.49).length, 1);
  assert.ok(got.channels[1].low.every((v) => Math.abs(v + 0.25) < 1e-3)); assert.ok(got.channels[1].high.every((v) => v === 0));
  let asked = 0;
  const coder = { take: async () => { throw new Error(); }, decode: async () => { throw new Error(); }, peaks: async () => { asked++; return got; }, onsets: async () => { throw new Error(); } }, m = new Materials({ listen() {} } as unknown as Library, { listen() {}, get: async (sha: string) => (sha === "gone" ? undefined : wave.body) } as unknown as Bodies, coder, () => {});
  assert.equal(await m.peaks({ sha256: "gone", frames: 1 }), null);
  await Promise.all([m.peaks({ sha256: "a", frames: 1000 }), m.peaks({ sha256: "a", frames: 1000 })]); assert.equal(asked, 1);
  for (let i = 0; i < 32; i++) await m.peaks({ sha256: String(i), frames: 1000 });
  await m.peaks({ sha256: "a", frames: 1000 }); assert.equal(asked, 34);
});
