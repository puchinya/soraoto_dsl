// Finds where sounds begin in a file, and splits clips there.
import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../scripts/songs.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { placeIn } from "../../engine/compiler/plan.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import type { AudioInfo } from "../../engine/compiler/song.ts";
import { type Onsets, OnsetFinder } from "../src/core/material/onsets.ts";
import { beatsOf, takenIn } from "../src/core/timing.ts";
import { clipsOf } from "../src/edit/audio.ts";
import { type Placed, cut, fine } from "../src/edit/clips.ts";
import { type Markers, addMark, attacksIn, dropMark, marksOf, moveMark, slicesOf } from "../src/edit/transients.ts";

/** A beat of a kick, a snare and hi-hats, whose places are known. Nothing lies quite on the grid. */
const HITS = Array.from({ length: 32 }, (_, n) => ({ at: 0.2 + n * 0.25 + 0.01 * Math.sin(n * 7), kind: (["kick", "hat", "snare", "hat"] as const)[n % 4], level: [0.8, 0.2, 0.6, 0.12][n % 4] }));
function beat(rate: number, { bass = 0, hits = HITS, seconds = 9 }: { bass?: number; hits?: readonly { at: number; kind: "kick" | "hat" | "snare" | "tone"; level: number }[]; seconds?: number } = {}) {
  let seed = 1;
  const noise = () => { seed = Math.imul(seed, 48271) >>> 0; return seed / 2 ** 31 - 1; }, out = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => bass * Math.sin((2 * Math.PI * 110 * i) / rate + 0.3 * Math.sin((2 * Math.PI * 5 * i) / rate)));
  for (const { at, kind, level } of hits) for (let i = Math.round(at * rate), j = 0; i < out.length && j < 2 * rate; i++, j++) {
    const t = j / rate, tone = (hz: number) => Math.sin(2 * Math.PI * hz * t);
    out[i] += level * (kind === "kick" ? Math.sin(2 * Math.PI * (52 * t + 3 * (1 - Math.exp(-30 * t)))) * Math.exp(-9 * t) : kind === "snare" ? 0.5 * (noise() + tone(190)) * Math.exp(-14 * t) : kind === "hat" ? 0.5 * noise() * Math.exp(-45 * t) : Math.min(1, t / 0.005) * (tone(440) + 0.4 * tone(880)) * Math.exp(-3 * t));
  }
  return out;
}
function find(samples: Float32Array, rate: number, channels = 1, side = 0, block = 4096): Onsets { const f = new OnsetFinder(rate, channels); for (let at = 0; at < samples.length; at += block) f.add(Math.min(block, samples.length - at), (i, c) => (channels > 1 && c !== side ? 0 : samples[at + i])); return f.end(); }
/** Each hit has one place, up to `early` seconds before it and never after it, and there are no others. */
function matches({ at }: Onsets, hits: readonly { at: number }[], early: number, what: string) {
  assert.equal(at.length, hits.length, `${what}: ${at.length} places for ${hits.length} hits`);
  hits.forEach((h, i) => assert.ok(at[i] <= h.at && at[i] >= h.at - early, `${what}: ${at[i]} for ${h.at}`));
}

test("the hits of a beat are found just before they sound", () => {
  for (const rate of [8000, 44100, 48000, 96000]) matches(find(beat(rate), rate), HITS, rate === 8000 ? 0.008 : 0.006, `${rate} Hz`);
  // It makes no difference how the samples come, and one side is enough.
  assert.deepEqual(find(beat(48000), 48000, 1, 0, 777), find(beat(48000), 48000));
  for (const side of [0, 1]) matches(find(beat(48000), 48000, 2, side), HITS, 0.006, `side ${side}`);
  matches({ ...find(beat(48000, { bass: 0.3 }), 48000), at: find(beat(48000, { bass: 0.3 }), 48000).at.filter((x) => x > 0) }, HITS, 0.015, "over a bass");
  const notes = Array.from({ length: 16 }, (_, i) => ({ at: 0.3 + i * 0.5, kind: "tone" as const, level: i % 2 ? 0.2 : 0.5 })), roll = Array.from({ length: 40 }, (_, i) => ({ at: 0.2 + i * 0.0625, kind: "snare" as const, level: 0.3 + i * 0.01 }));
  matches(find(beat(48000, { hits: notes }), 48000), notes, 0.008, "notes"); matches(find(beat(48000, { hits: roll, seconds: 4 }), 48000), roll, 0.008, "a roll");
});
test("loud hits are strong, and what only goes on has no transient", () => {
  const { strength } = find(beat(48000), 48000), of = (kind: string) => HITS.flatMap((h, i) => (h.kind === kind ? [strength[i]] : []));
  assert.ok(Math.min(...of("kick"), ...of("snare")) > 0.6 && Math.max(...of("hat")) < 0.5 && Math.min(...strength) > 0 && Math.max(...strength) <= 1, [...strength].join());
  let seed = 1;
  const noise = Float32Array.from({ length: 480_000 }, () => { seed = Math.imul(seed, 48271) >>> 0; return 0.3 * (seed / 2 ** 31 - 1); });
  for (const samples of [new Float32Array(48000), beat(48000, { hits: [], bass: 0.5 }), noise, new Float32Array(10), new Float32Array(0)]) assert.deepEqual([...find(samples, 48000).at].filter((x) => x > 0), []);
});

const info: AudioInfo = { sha256: "0".repeat(64), sampleRate: 48000, channels: 1, frames: 480_000 };
function read(clip: string, top = "tempo: 60", more = "") {
  const source = `${top}\ntrack V { }\nsection A 4 { ${more} V { audio { ${clip} } } }\n`, { song, diagnostics } = compile(source, { catalog, audio: () => info });
  assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), []);
  const [placed]: Placed[] = clipsOf(parse(source).file, { section: "A", track: "V" }).map((c, n) => { const sounds = song.tracks[0].clips.find((x) => x.sources[0].from === c.from)!; return { n, at: sounds.start, beats: beatsOf(song, sounds), sounds }; });
  return { song, placed };
}
const file = (list: [number, number][]): Onsets => ({ at: Float32Array.from(list, (x) => x[0]), strength: Float32Array.from(list, (x) => x[1]) }), beats = (list: readonly { value: number }[]) => list.map((x) => +x.value.toFixed(3));

test("a transient of the file is found wherever the clip plays it", () => {
  const all = file([[0.5, 1], [2.5, 1], [4.5, 1], [9.5, 1]]);
  for (const [clip, top, more] of [
    ['1.1 "a.wv"'], ['1.3 "a.wv" { source_start: 1s  source_end: 9s }'], ['1.1 "a.wv" { reverse: true  source_start: 1s }'], ['1.1 "a.wv" { stretch: 1.25 }'], ['1.1 "a.wv" { source_tempo: 90 }'], ['1.1 "a.wv"', "tempo: 60", "tempo { 60 -> 110 | % | % | % | }"],
    ['1.1 "a.wv" { source_end: 3s  loop { repeat: 4 } }'], ['1.1 "a.wv" { source_start: 1s  source_end: 7s  loop { source_start: 2s  source_end: 5s  repeat: 3 } }'], ['1.1 "a.wv" { source_end: 5s  reverse: true  loop { source_start: 2s  source_end: 4.75s  repeat: 3 } }'], ['1.1 "a.wv" { length: 13/4  loop { source_start: 1s  source_end: 4s  repeat: infinite } }'],
  ] as const) {
    const { song, placed } = read(clip, top, more), got = attacksIn(song, placed, all), sounds = placed.sounds;
    for (const { at } of got) { const place = placeIn(sounds, takenIn(song, sounds, at.minus(placed.at).value)); assert.ok([...all.at].some((x) => Math.abs(x - place) < 0.002), `${clip}: ${at} plays ${place}`); }
    // None is left out: along the clip, each pass over one of them is there.
    let last = placeIn(sounds, 0), want = 0;
    for (let b = 0.01; b < placed.beats; b += 0.01) { const now = placeIn(sounds, takenIn(song, sounds, b)); if (Math.abs(now - last) < 0.1) want += [...all.at].filter((x) => x >= Math.min(now, last) && x < Math.max(now, last)).length; last = now; }
    assert.equal(got.length, want, clip);
  }
});
test("the sensitivity, the range and the markers of the user decide where it is split", () => {
  const { song, placed } = read('1.1 "a.wv"'), attacks = attacksIn(song, placed, file([[0.02, 1], [1, 0.9], [2, 0.3], [3, 0.6], [4, 0.9], [9.98, 1]])), whole = { from: placed.at, to: fine(10) };
  let m: Markers = { range: whole, sense: 50, own: [], off: [] };
  const now = (x = m) => marksOf(song, placed, x, attacks);
  // The scraps at the ends are not split off.
  assert.deepEqual(beats(now()), [1, 3, 4]); assert.deepEqual(beats(now({ ...m, sense: 100 })), [1, 2, 3, 4]); assert.deepEqual(beats(now({ ...m, sense: 0 })), []); assert.deepEqual(beats(now({ ...m, range: { from: ratio(2), to: ratio(4) } })), [3]);
  m = addMark(m, now(), ratio(5, 2)); assert.deepEqual(beats(now()), [1, 2.5, 3, 4]);
  // Too close to another one, or outside.
  for (const at of [ratio(301, 100), ratio(0), ratio(11)]) assert.equal(addMark(m, now(), at), m);
  m = dropMark(m, now()[0]); assert.deepEqual(beats(now()), [2.5, 3, 4]);
  // It stops beside its neighbours, and stays with another sensitivity.
  const far = moveMark(m, now(), now()[2], ratio(1)); assert.equal(far.at.value, 3 + 1 / 32); m = moveMark(m, now(), now()[2], ratio(7, 2)).markers;
  assert.deepEqual(beats(now()), [2.5, 3, 3.5]); assert.deepEqual(beats(now({ ...m, sense: 0 })), [2.5, 3.5]); assert.deepEqual(beats(now({ ...m, sense: 100 })), [2, 2.5, 3, 3.5]);
  m = dropMark(m, ratio(5, 2)); assert.deepEqual(beats(now()), [3, 3.5]);
  assert.deepEqual(slicesOf(m, now()).map((r) => beats([r.from, r.to])), [[0, 3], [3, 3.5], [3.5, 10]]); assert.equal(cut(song, placed, now()).length, 3); assert.equal(slicesOf(m, []).length, 1);
});
