// The files of the audio exports.
import assert from "node:assert";
import { test } from "node:test";
import { sameEachTime } from "../../engine/host/descriptor.ts";
import { crc, mux } from "../src/core/opus.ts";
import type { Sound } from "../src/core/player.ts";
import { type WavOptions, ditherOf, encodeWav, gainOf } from "../src/core/wav.ts";

const text = (bytes: Uint8Array, from: number, to: number) => Buffer.from(bytes.slice(from, to)).toString();

const PLAIN: WavOptions = { bitDepth: 16, normalize: "off", dither: "none", ditherSeed: 0 };

test("WAV", () => {
  const channels = [new Float32Array([0, 0.5, -0.5, 1]), new Float32Array([0, -0.5, 0.5, -1])];
  const sound: Sound = { numberOfChannels: 2, length: 4, sampleRate: 48000, getChannelData: (c) => channels[c] };
  for (const bits of [16, 24] as const) {
    const file = encodeWav(sound, { ...PLAIN, bitDepth: bits }), v = new DataView(file.buffer), bytes = bits / 8;
    assert.deepStrictEqual([text(file, 0, 4), text(file, 8, 16), text(file, 36, 40)], ["RIFF", "WAVEfmt ", "data"]);
    assert.deepStrictEqual([file.length, v.getUint32(4, true), v.getUint32(40, true)], [44 + 8 * bytes, 36 + 8 * bytes, 8 * bytes]);
    assert.deepStrictEqual([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)], [1, 2, 48000, 96000 * bytes, 2 * bytes, bits]);
    const full = 2 ** (bits - 1), at = (i: number) => (bits === 16 ? v.getInt16(44 + 2 * i, true) : (v.getInt8(46 + 3 * i) << 16) | v.getUint16(44 + 3 * i, true));
    assert.deepStrictEqual(Array.from({ length: 8 }, (_, i) => at(i)), [0, 0, full / 2, -full / 2, -full / 2, full / 2, full - 1, -full]);
  }
  const loud: Sound = { ...sound, getChannelData: (c) => channels[c].map((x) => 2 * x) }, last = (s: Sound, normalize: WavOptions["normalize"]) => new DataView(encodeWav(s, { ...PLAIN, normalize }).buffer).getInt16(44 + 14, true);
  assert.strictEqual(new DataView(encodeWav(loud, PLAIN).buffer).getInt16(44 + 4, true), 32767, "without normalize, what is too loud is cut");
  assert.deepStrictEqual([last(loud, "overload_only"), last(loud, "on")], [-32768, -Math.round(10 ** (-1 / 20) * 32768)]);
});

test("normalize", () => {
  const gain = (peak: number, normalize: WavOptions["normalize"]) => +gainOf([new Float32Array([0, peak / 2]), new Float32Array([-peak, 0])], normalize).toFixed(6), top = 10 ** (-1 / 20);
  assert.deepStrictEqual([0.25, 1, 4].map((p) => gain(p, "off")), [1, 1, 1]);
  assert.deepStrictEqual([0.25, 1, 4].map((p) => gain(p, "overload_only")), [1, 1, 0.25], "it only turns down");
  assert.deepStrictEqual([0.25, 1, 4].map((p) => gain(p, "on")), [4 * top, top, top / 4].map((x) => +x.toFixed(6)), "every peak comes to -1 dBFS");
  assert.strictEqual(gain(0, "on"), 1, "silence stays silence");
});

test("plugins for deterministic_dsp", () => {
  const renderer = { bus_id: 0, parameters: [], control_hz: 100, timeout_ms: 1000 };
  assert.deepStrictEqual([{}, { deterministic_dsp: false }, { deterministic_dsp: true }, { deterministic_dsp: true, renderer }, { deterministic_dsp: true, renderer: { ...renderer, repeatable: false } }].map(sameEachTime), [false, false, true, true, false]);
});

test("dither", () => {
  const n = 1 << 18, take = (seed: number, channel: number) => Float64Array.from({ length: n }, (_, i) => ditherOf(seed, channel)(i)), mean = (f: (i: number) => number) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s / n; };
  const all = [take(0, 0), take(0, 1), take(1, 0), take(2 ** 32, 0)];
  // A triangle from -1 to 1 LSB has the variance 1/6. No sample tells anything of the next, or of another channel or seed.
  for (const a of all) {
    assert(Math.abs(mean((i) => a[i])) < 0.004 && Math.abs(mean((i) => a[i] ** 2) - 1 / 6) < 0.002 && a.every((x) => x > -1 && x < 1));
    for (const lag of [1, 2, 3, 64]) assert(Math.abs(mean((i) => a[i] * a[(i + lag) % n])) < 0.002, `lag ${lag}`);
    for (const b of all) if (a !== b) assert(Math.abs(mean((i) => a[i] * b[i])) < 0.002);
  }
  // What is quieter than a step is still there on average.
  const quiet: Sound = { numberOfChannels: 1, length: n, sampleRate: 48000, getChannelData: () => new Float32Array(n).fill(0.3 / 32768) }, read = (o: Partial<WavOptions>) => { const v = new DataView(encodeWav(quiet, { ...PLAIN, ...o }).buffer); return (i: number) => v.getInt16(44 + 2 * i, true); };
  assert(Math.abs(mean(read({ dither: "tpdf" })) - 0.3) < 0.006); assert.strictEqual(mean(read({})), 0);
  const file = (ditherSeed: number) => encodeWav(quiet, { ...PLAIN, dither: "tpdf", ditherSeed });
  assert.deepStrictEqual(file(7), file(7), "the same song and seed give the same file"); assert.notDeepStrictEqual(file(7), file(8));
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
  const p = pages(mux(packets, { channels: 2, preSkip, frames, title: "曲" })), [head] = p[0].packets, last = p.at(-1)!;
  assert.deepStrictEqual([p[0].flags, text(head, 0, 8), head[9], head[10] + 256 * head[11]], [2, "OpusHead", 2, preSkip]);
  assert(Buffer.from(p[1].packets[0]).toString().includes("TITLE=曲") && p[1].packets.length === 1, "OpusTags");
  assert(p.every((x, i) => x.sequence === i), "page numbers are consecutive");
  assert(last.flags === 4 && p.slice(1, -1).every((x) => x.flags === 0), "the end of the stream is marked once");
  assert.strictEqual(last.granule, preSkip + frames, "the length of the file is that of the audio");
  const got = p.slice(2).flatMap((x) => x.packets);
  assert.strictEqual(got.length, Math.ceil((preSkip + frames) / 960));
  got.forEach((x, i) => assert.deepStrictEqual(x, packets[i].data));
  assert.throws(() => mux(packets.slice(0, 10), { channels: 2, preSkip, frames }), /shorter/);
});
