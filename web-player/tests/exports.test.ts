// The files of the audio exports.
import assert from "node:assert";
import { test } from "node:test";
import { crc, mux } from "../src/core/opus.ts";
import type { Sound } from "../src/core/player.ts";
import { encodeWav } from "../src/core/wav.ts";

const text = (bytes: Uint8Array, from: number, to: number) => Buffer.from(bytes.slice(from, to)).toString();

test("WAV", () => {
  const channels = [new Float32Array([0, 0.5, -0.5, 1]), new Float32Array([0, -0.5, 0.5, -1])];
  const sound: Sound = { numberOfChannels: 2, length: 4, sampleRate: 48000, getChannelData: (c) => channels[c] };
  for (const bits of [16, 24] as const) {
    const file = encodeWav(sound, bits), v = new DataView(file.buffer), bytes = bits / 8;
    assert.deepStrictEqual([text(file, 0, 4), text(file, 8, 16), text(file, 36, 40)], ["RIFF", "WAVEfmt ", "data"]);
    assert.deepStrictEqual([file.length, v.getUint32(4, true), v.getUint32(40, true)], [44 + 8 * bytes, 36 + 8 * bytes, 8 * bytes]);
    assert.deepStrictEqual([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)], [1, 2, 48000, 96000 * bytes, 2 * bytes, bits]);
    const full = 2 ** (bits - 1), at = (i: number) => (bits === 16 ? v.getInt16(44 + 2 * i, true) : (v.getInt8(46 + 3 * i) << 16) | v.getUint16(44 + 3 * i, true));
    assert.deepStrictEqual(Array.from({ length: 8 }, (_, i) => at(i)), [0, 0, full / 2, -full / 2, -full / 2, full / 2, full - 1, -full]);
  }
  const loud: Sound = { ...sound, getChannelData: (c) => channels[c].map((x) => 2 * x) }, v = new DataView(encodeWav(loud, 16, true).buffer);
  assert.strictEqual(v.getInt16(44 + 12, true), Math.round(0.999 * 32767), "normalize brings the peak below full scale");
  assert.strictEqual(new DataView(encodeWav(loud, 16).buffer).getInt16(44 + 4, true), 32767, "without it, what is too loud is cut");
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
