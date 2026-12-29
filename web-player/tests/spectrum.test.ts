// The picture of the frequencies: the right place, the right level.
import assert from "node:assert/strict";
import { test } from "node:test";
import { POINTS, SILENT, placeOf, spectrumOf } from "../src/core/spectrum.ts";

const soundOf = (left: (i: number) => number, right = left) => { const s = new Float32Array(16384); for (let i = 0; i < 8192; i++) { const at = (i >> 7) * 256 + (i & 127); s[at] = left(i); s[at + 128] = right(i); } return s; };
const highest = (levels: Float32Array) => { const at = levels.indexOf(Math.max(...levels)); return { place: at / (POINTS - 1), level: levels[at] }; };

test("a sine is at its frequency, with its level", () => {
  for (const rate of [44100, 48000, 96000]) for (const hz of [30, 55, 100, 440, 1000, 3333, 9000, 18000]) for (const gain of [0, -24]) {
    const { place, level } = highest(spectrumOf(soundOf((i) => 10 ** (gain / 20) * Math.sin(2 * Math.PI * hz * i / rate)), rate)), name = `${hz} Hz, ${gain} dB at ${rate} Hz`;
    assert.ok(Math.abs(place - placeOf(hz)) <= 1.5 / POINTS, `${name}: at ${20 * 1000 ** place}`);
    assert.ok(Math.abs(level - gain) < 0.5, `${name}: ${level}`);
  }
});
test("what is opposite on the two sides does not vanish, and one side is 3 dB less", () => {
  const sine = (i: number) => Math.sin(2 * Math.PI * 1000 * i / 48000);
  assert.ok(Math.abs(highest(spectrumOf(soundOf(sine, (i) => -sine(i)), 48000)).level) < 0.5);
  const both = highest(spectrumOf(soundOf(sine), 48000)).level;
  for (const one of [soundOf(sine, () => 0), soundOf(() => 0, sine)]) assert.ok(Math.abs(both - 3.01 - highest(spectrumOf(one, 48000)).level) < 0.1);
});
test("a tone leaves the pitches far from it free, and silence is silent", () => {
  const levels = spectrumOf(soundOf((i) => Math.sin(2 * Math.PI * 1000 * i / 48000)), 48000);
  for (const hz of [100, 5000]) assert.ok(levels[Math.round(placeOf(hz) * (POINTS - 1))] < -80, `${hz} Hz`);
  assert.ok(spectrumOf(new Float32Array(16384), 48000).every((v) => v === SILENT));
});
