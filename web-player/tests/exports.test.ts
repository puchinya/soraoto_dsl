// The files of the audio exports.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sameEachTime } from "../../engine/host/descriptor.ts";
import { crc, mux } from "../src/core/opus.ts";
import { filesIn } from "../../engine/ui/archive.ts";
import type { Sound } from "../src/core/player.ts";
import { type StemSource, stemFiles, writeStems } from "../src/core/stems.ts";
import { Codec, Decoder, Encoder } from "soraoto-wasm-codecs";
import { type OpenWriter, FORMATS, type SoundOptions, TAGS, tagsOf, writeSong, zipped } from "../src/core/formats.ts";
import { ditherOf, gainOf, wavWriter } from "../src/core/wav.ts";

const text = (bytes: Uint8Array, from: number, to: number) => Buffer.from(bytes.slice(from, to)).toString();

type WavOptions = Omit<SoundOptions, "format">;
const PLAIN: WavOptions = { bitDepth: 16, normalize: "off", dither: "none", ditherSeed: 0 };
const codecs = Object.fromEntries((["flac", "wavpack", "opus"] as const).map((f) => [f, new Codec(new WebAssembly.Module(readFileSync(new URL(import.meta.resolve(`soraoto-wasm-codecs/${f}.wasm`)))))])) as Record<"flac" | "wavpack" | "opus", Codec>;
/** As the worker does it, but here. */
const open: OpenWriter = (format, options) => {
  if (format === "wav") return wavWriter(options);
  if (format === "opus") throw new Error("Opus needs a browser");
  let file = new Uint8Array(0);
  const encoder = new Encoder(codecs[format], { ...options, bitDepth: options.bitDepth as 16 }, (bytes, at) => { if (at + bytes.length > file.length) { const longer = new Uint8Array(at + bytes.length); longer.set(file); file = longer; } file.set(bytes, at); });
  return { write: (samples) => encoder.encode(samples), async end() { encoder.end(); encoder.close(); return new Blob([file]); } };
};
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const encodeWav = async (sound: Sound, options: WavOptions) => bytesOf(await writeSong(sound, { ...options, format: "wav", tags: { TITLE: "曲" } }, open));

test("WAV", async () => {
  const channels = [new Float32Array([0, 0.5, -0.5, 1]), new Float32Array([0, -0.5, 0.5, -1])];
  const sound: Sound = { numberOfChannels: 2, length: 4, sampleRate: 48000, getChannelData: (c) => channels[c] };
  for (const bits of [16, 24] as const) {
    const file = await encodeWav(sound, { ...PLAIN, bitDepth: bits }), v = new DataView(file.buffer), bytes = bits / 8;
    assert.deepStrictEqual([text(file, 0, 4), text(file, 8, 16), text(file, 36, 40)], ["RIFF", "WAVEfmt ", "data"]);
    assert.deepStrictEqual([file.length, v.getUint32(4, true), v.getUint32(40, true)], [44 + 8 * bytes, 36 + 8 * bytes, 8 * bytes]);
    assert.deepStrictEqual([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)], [1, 2, 48000, 96000 * bytes, 2 * bytes, bits]);
    const full = 2 ** (bits - 1), at = (i: number) => (bits === 16 ? v.getInt16(44 + 2 * i, true) : (v.getInt8(46 + 3 * i) << 16) | v.getUint16(44 + 3 * i, true));
    assert.deepStrictEqual(Array.from({ length: 8 }, (_, i) => at(i)), [0, 0, full / 2, -full / 2, -full / 2, full / 2, full - 1, -full]);
  }
  const loud: Sound = { ...sound, getChannelData: (c) => channels[c].map((x) => 2 * x) }, last = async (s: Sound, normalize: WavOptions["normalize"]) => new DataView((await encodeWav(s, { ...PLAIN, normalize })).buffer).getInt16(44 + 14, true);
  assert.strictEqual(new DataView((await encodeWav(loud, PLAIN)).buffer).getInt16(44 + 4, true), 32767, "without normalize, what is too loud is cut");
  assert.deepStrictEqual([await last(loud, "overload_only"), await last(loud, "on")], [-32768, -Math.round(10 ** (-1 / 20) * 32768)]);
});

test("WAV with 32 bits", async () => {
  const channels = [new Float32Array([0.1, 2]), new Float32Array([-0.1, -3])], file = await encodeWav({ numberOfChannels: 2, length: 2, sampleRate: 96000, getChannelData: (c) => channels[c] }, { ...PLAIN, dither: "tpdf", bitDepth: 32 }), v = new DataView(file.buffer);
  assert.deepStrictEqual([text(file, 0, 4), v.getUint32(4, true), text(file, 8, 16), v.getUint32(16, true), v.getUint16(20, true), v.getUint16(34, true), text(file, 38, 42), v.getUint32(46, true), text(file, 50, 54), v.getUint32(54, true)], ["RIFF", 66, "WAVEfmt ", 18, 3, 32, "fact", 2, "data", 16]);
  assert.deepStrictEqual([0, 4, 8, 12].map((at) => v.getFloat32(58 + at, true)), [0.1, -0.1, 2, -3].map(Math.fround), "nothing is cut, and there is no noise");
});

test("stems", async () => {
  assert.deepStrictEqual(stemFiles("Song-Stems", ["Lead", "lead", "ベース"], "wav"), ["Song-Stems-Lead.wav", "Song-Stems-lead-2.wav", "Song-Stems-ベース.wav"]);
  // Two channels in pieces of 3 and 2 samples. The second is twice as loud.
  const sound = Float32Array.from([0.1, -0.2, 0.3, 0.4, 2]), source: StemSource = async ({ begin, block }) => { begin(5); const buffer = new Float32Array(3); for (const [from, to] of [[0, 3], [3, 5]]) for (const stem of [0, 1]) { const part = buffer.subarray(0, to - from); part.set(sound.slice(from, to).map((x) => x * (stem + 1) / 2)); block(stem, [part, part], from); } };
  const read = async (o: Partial<WavOptions>) => Promise.all((await filesIn(await writeStems(["a.wav", "b.wav"], { ...PLAIN, bitDepth: 32, sampleRate: 48000, format: "wav", tags: [{ TITLE: "a" }, {}], ...o }, source, open))).map(async (f) => new Uint8Array(await f.body.arrayBuffer())));
  const left = (file: Uint8Array) => { const v = new DataView(file.buffer); return Array.from({ length: (file.length - 58) / 8 }, (_, i) => v.getFloat32(58 + 8 * i, true)); }, near = (a: number[], gain: number) => a.length === 5 && a.every((x, i) => Math.abs(x - sound[i] * gain) < 1e-6);
  const plain = await read({}), safe = await read({ normalize: "overload_only" }), full = await read({ normalize: "on" }), top = 10 ** (-1 / 20) / 2;
  assert(near(left(plain[0]), 0.5) && near(left(plain[1]), 1)); assert(near(left(safe[0]), 0.25) && near(left(safe[1]), 0.5), "one gain for all"); assert(near(left(full[0]), top / 2) && near(left(full[1]), top));
  const alone = await encodeWav({ numberOfChannels: 2, length: 5, sampleRate: 48000, getChannelData: () => sound.map((x) => x / 2) }, { ...PLAIN, dither: "tpdf" });
  const noisy = await read({ bitDepth: 16, dither: "tpdf" }); assert.deepStrictEqual(noisy[0], alone, "pieces make the same file as the whole");
  const big: StemSource = async ({ begin }) => { begin(2 ** 28); };
  await assert.rejects(writeStems(["a.wav", "b.wav"], { ...PLAIN, bitDepth: 32, sampleRate: 48000, format: "wav", tags: [{ TITLE: "a" }, {}] }, big, open), /4 GB/);
});

test("FLAC and WavPack have the samples of the WAV", async () => {
  const n = 70_000, channels = [1, 2].map((k) => Float32Array.from({ length: n }, (_, i) => 1.2 * Math.sin(i * k / 50))), sound: Sound = { numberOfChannels: 2, length: n, sampleRate: 44100, getChannelData: (c) => channels[c] };
  for (const format of ["flac", "wavpack"] as const) for (const bitDepth of codecs[format].info.bitDepths) {
    const options = { ...PLAIN, bitDepth, dither: "tpdf" as const }, wav = await encodeWav(sound, options), decoder = new Decoder(codecs[format], await bytesOf(await writeSong(sound, { ...options, format, tags: { TITLE: "曲" } }, open))), back = wavWriter({ sampleRate: 44100, channels: 2, bitDepth, frames: n, tags: {} });
    for (let part; (part = decoder.read());) void back.write(part);
    assert.deepStrictEqual(await bytesOf(await back.end()), wav, `${format} ${bitDepth}`);
  }
  // Every stem is a file of the format, with the same samples as alone.
  const source: StemSource = async ({ begin, block }) => { begin(n); for (const stem of [0, 1]) for (let at = 0; at < n; at += 65536) block(stem, channels.map((c) => c.subarray(at, at + 65536)), at); };
  const files = await filesIn(await writeStems(["a.flac", "b.flac"], { ...PLAIN, format: "flac", sampleRate: 44100, tags: [{}, { TITLE: "b" }] }, source, open));
  for (const f of files) assert.deepStrictEqual([f.path.endsWith(".flac"), new Decoder(codecs.flac, await bytesOf(f.body)).info.frames], [true, n]);
});

test("what a file says of the song", async () => {
  // The app offers what the codecs can do.
  for (const [f, { info }] of Object.entries(codecs)) { assert.deepStrictEqual([FORMATS[f as "flac"].depths, FORMATS[f as "flac"].extension], [info.bitDepths, info.extension]); assert(TAGS.every((n) => info.tags.includes(n.toUpperCase()))); }
  const song = { title: "曲", info: { artist: "作者", comment: "a\nb" } };
  assert.deepStrictEqual(tagsOf(song, TAGS), { TITLE: "曲", ARTIST: "作者", COMMENT: "a\nb" });
  assert.deepStrictEqual(tagsOf(song, ["comment", "title", "genre"], "Bass"), { TITLE: "曲 - Bass", COMMENT: "a\nb" });
  assert.deepStrictEqual([tagsOf(song, [], "Bass"), tagsOf({ title: "", info: {} }, TAGS), tagsOf({ title: "", info: {} }, TAGS, "Bass")], [{}, {}, { TITLE: "Bass" }]);
  const sound: Sound = { numberOfChannels: 2, length: 9000, sampleRate: 48000, getChannelData: () => Float32Array.from({ length: 9000 }, (_, i) => Math.sin(i / 9) / 2) }, make = async (format: "flac" | "wavpack" | "wav", tags: Record<string, string>) => bytesOf(await writeSong(sound, { ...PLAIN, format, tags }, open)), samples = (format: "flac" | "wavpack", file: Uint8Array) => { const d = new Decoder(codecs[format], file), all: number[] = []; for (let p; (p = d.read());) all.push(...p); d.close(); return all; };
  // The longest texts that a song can have fit into every file.
  const most = Object.fromEntries(TAGS.map((n) => [n.toUpperCase(), "x".repeat(8000)]));
  for (const format of ["flac", "wavpack"] as const) {
    const plain = await make(format, {}), file = await make(format, tagsOf(song, TAGS)); assert(Buffer.from(file).includes("作者") && !Buffer.from(plain).includes("作者"));
    assert.deepStrictEqual(samples(format, file), samples(format, plain)); assert((await make(format, most)).length > 48000);
  }
  assert.deepStrictEqual(await make("wav", tagsOf(song, TAGS)), await make("wav", {}), "a WAV has no tags");
  assert.strictEqual(pages(mux([{ data: new Uint8Array(9), samples: 960 }], { channels: 2, preSkip: 0, frames: 960, tags: most }))[1].packets.length, 1);
});

test("a WAV in a ZIP", async () => {
  const wav = new Blob([new Uint8Array(100_000)]), zip = await zipped("a.wav", wav), [file] = await filesIn(zip);
  assert(zip.size < 1000); assert.strictEqual(file.path, "a.wav"); assert.deepStrictEqual(await bytesOf(file.body), await bytesOf(wav));
});

test("normalize", () => {
  const gain = (peak: number, normalize: WavOptions["normalize"]) => +gainOf([new Float32Array([0, peak / 2]), new Float32Array([-peak, 0])], normalize).toFixed(6), top = 10 ** (-1 / 20);
  assert.deepStrictEqual([0.25, 1, 4].map((p) => gain(p, "off")), [1, 1, 1]);
  assert.deepStrictEqual([0.25, 1, 4].map((p) => gain(p, "overload_only")), [1, 1, 0.25], "it only turns down");
  assert.deepStrictEqual([0.25, 1, 4].map((p) => gain(p, "on")), [4 * top, top, top / 4].map((x) => +x.toFixed(6)), "every peak comes to -1 dBFS");
  assert.strictEqual(gain(0, "on"), 1, "silence stays silence");
});

test("plugins for deterministic_dsp", () => {
  const renderer = { bus_id: 0, parameters: [], control_hz: 100, timeout_ms: 1000, timeline: "none" as const };
  assert.deepStrictEqual([{}, { deterministic_dsp: false }, { deterministic_dsp: true }, { deterministic_dsp: true, renderer }, { deterministic_dsp: true, renderer: { ...renderer, repeatable: false } }].map(sameEachTime), [false, false, true, true, false]);
});

test("dither", async () => {
  const n = 1 << 18, take = (seed: number, channel: number) => Float64Array.from({ length: n }, (_, i) => ditherOf(seed, channel)(i)), mean = (f: (i: number) => number) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s / n; };
  const all = [take(0, 0), take(0, 1), take(1, 0), take(2 ** 32, 0)];
  // A triangle from -1 to 1 LSB has the variance 1/6. No sample tells anything of the next, or of another channel or seed.
  for (const a of all) {
    assert(Math.abs(mean((i) => a[i])) < 0.004 && Math.abs(mean((i) => a[i] ** 2) - 1 / 6) < 0.002 && a.every((x) => x > -1 && x < 1));
    for (const lag of [1, 2, 3, 64]) assert(Math.abs(mean((i) => a[i] * a[(i + lag) % n])) < 0.002, `lag ${lag}`);
    for (const b of all) if (a !== b) assert(Math.abs(mean((i) => a[i] * b[i])) < 0.002);
  }
  // What is quieter than a step is still there on average.
  const quiet: Sound = { numberOfChannels: 1, length: n, sampleRate: 48000, getChannelData: () => new Float32Array(n).fill(0.3 / 32768) }, read = async (o: Partial<WavOptions>) => { const v = new DataView((await encodeWav(quiet, { ...PLAIN, ...o })).buffer); return (i: number) => v.getInt16(44 + 2 * i, true); };
  assert(Math.abs(mean(await read({ dither: "tpdf" })) - 0.3) < 0.006); assert.strictEqual(mean(await read({})), 0);
  const file = (ditherSeed: number) => encodeWav(quiet, { ...PLAIN, dither: "tpdf", ditherSeed });
  assert.deepStrictEqual(await file(7), await file(7), "the same song and seed give the same file"); assert.notDeepStrictEqual(await file(7), await file(8));
});

function pages(file: Uint8Array) {
  const out = [];
  for (let at = 0; at < file.length;) {
    assert.strictEqual(text(file, at, at + 4), "OggS");
    const n = file[at + 26], lacing = [...file.slice(at + 27, at + 27 + n)], size = 27 + n + lacing.reduce((a, x) => a + x, 0), raw = file.slice(at, at + size), v = new DataView(raw.buffer), stored = v.getUint32(22, true);
    raw.fill(0, 22, 26);
    assert.strictEqual(crc(raw), stored, "checksum of the page");
    const packets: Uint8Array[] = [];
    let p = 27 + n, length = 0;
    for (const x of lacing) { length += x; if (x < 255) { packets.push(raw.slice(p, p + length)); p += length; length = 0; } }
    out.push({ flags: raw[5], granule: Number(v.getBigUint64(6, true)), sequence: v.getUint32(18, true), packets });
    at += size;
  }
  return out;
}

test("Ogg Opus", () => {
  assert.strictEqual(crc(Buffer.from("123456789")), 0x89a1897f, "CRC-32 without reflection");
  // 3 s plus a partial packet, with packet sizes around the 255-byte lacing limit
  const frames = 48000 * 3 + 123, preSkip = 312, packets = Array.from({ length: 160 }, (_, i) => ({ data: new Uint8Array([0, 254, 255, 256, 510, 900][i % 6]).fill(i), samples: 960 }));
  const p = pages(mux(packets, { channels: 2, preSkip, frames, tags: { TITLE: "曲", ARTIST: "作者" } })), [head] = p[0].packets, last = p.at(-1)!;
  assert.deepStrictEqual([p[0].flags, text(head, 0, 8), head[9], head[10] + 256 * head[11]], [2, "OpusHead", 2, preSkip]);
  assert(Buffer.from(p[1].packets[0]).toString().includes("\x0a\0\0\0soraotoDSL\x02\0\0\0\x09\0\0\0TITLE=曲\x0d\0\0\0ARTIST=作者") && p[1].packets.length === 1, "OpusTags");
  assert(p.every((x, i) => x.sequence === i), "page numbers are consecutive");
  assert(last.flags === 4 && p.slice(1, -1).every((x) => x.flags === 0), "the end of the stream is marked once");
  assert.strictEqual(last.granule, preSkip + frames, "the length of the file is that of the audio");
  const got = p.slice(2).flatMap((x) => x.packets);
  assert.strictEqual(got.length, Math.ceil((preSkip + frames) / 960));
  got.forEach((x, i) => assert.deepStrictEqual(x, packets[i].data));
  assert.throws(() => mux(packets.slice(0, 10), { channels: 2, preSkip, frames }), /shorter/);
});
