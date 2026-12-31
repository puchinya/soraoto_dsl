// Where a recording lies in the song, and how it gets into the text.
import assert from "node:assert/strict";
import { COUNT, chirp, find, lateFrom } from "../src/core/recording/latency.ts";
import test from "node:test";
import { catalog } from "../scripts/songs.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import { type Clock, LEAD, type Run, TAIL, filesOf, passesOf } from "../src/core/recording/place.ts";
import { applied } from "../src/edit/check.ts";
import { type Sounded, addRecording, clipsOfTrack, lateOf, moveSound } from "../src/edit/record.ts";
import type { Change } from "../src/edit/text.ts";

const RATE = 48000, clock: Clock = { sampleAt: (b) => Math.round(b * 24000), beatAt: (s) => s / 24000 }, bars = Array.from({ length: 400 }, (_, i) => i * 4);
const run = (more: Partial<Run> = {}): Run => ({ rate: RATE, start: 1_000_064, from: 4, loop: null, end: 64, slips: [], ...more });
const audio = (path: string) => ({ sha256: path.replace(/\W/g, "").padEnd(64, "0").slice(0, 64), sampleRate: 48000, channels: 1, frames: 960_000 });
const read = (source: string) => { const { song, diagnostics } = compile(source, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), [], source); return song; };
const edit = (source: string, changes: Change[]) => { const next = applied(source, changes); read(next); return next; };
const SONG = (body: string) => `tempo: 120\ntrack V {\n  ${body}\n}\nsection A 16 { }\n`, take = (path: string, at: number, beats: number, start = 1.1): Sounded[] => [{ path, at: ratio(at), beats: ratio(beats), start }];
const add = (source: string, ...takes: Sounded[][]) => edit(source, addRecording(source, parse(source).file, read(source), "V", takes)), compOf = (s: string) => /comp \{([^}]*)\}/.exec(s)?.[1].trim().replace(/\s+/g, " ");

test("a recording goes from its start to where it stopped, or to the end of the song", () => {
  assert.deepEqual(passesOf(run(), clock, 1_000_064 + 48000), [[{ at: 4, to: 6, from: 1_000_064 }]]);
  assert.deepEqual(passesOf(run(), clock, 99_000_000), [[{ at: 4, to: 64, from: 1_000_064 }]]);
  assert.deepEqual(passesOf(run(), clock, 1_000_064), []);
});
test("each time through a loop is a pass, and all of them keep to the samples of the song", () => {
  const all = passesOf(run({ from: 6, loop: { from: 4, to: 8 } }), clock, 1_000_064 + 48000 + 2 * 96000 + 24000);
  assert.deepEqual(all, [[{ at: 6, to: 8, from: 1_000_064 }], [{ at: 4, to: 8, from: 1_048_064 }], [{ at: 4, to: 8, from: 1_144_064 }], [{ at: 4, to: 5, from: 1_240_064 }]]);
  assert.equal(passesOf(run({ loop: { from: 4, to: 8 } }), clock, 1_000_064 + 96000).length, 1, "nothing begins at the very end");
});
test("where the song stood still, what follows is put to the song again", () => {
  const all = passesOf(run({ loop: { from: 4, to: 8 }, slips: [{ frame: 1_024_064, by: 256 }] }), clock, 1_000_064 + 96000 + 256 + 24000);
  assert.deepEqual(all, [[{ at: 4, to: 5, from: 1_000_064 }, { at: 5, to: 8, from: 1_024_320 }], [{ at: 4, to: 5, from: 1_096_320 }]]);
});
test("a file has sound before and after its clip", () => {
  const [cut, ...none] = filesOf([{ at: 4, to: 6, from: 1_000_064 }], RATE, clock, 1e9, bars);
  assert.equal(none.length, 0); assert.equal(cut.from, 1_000_064 - LEAD * RATE); assert.equal(cut.to, 1_000_064 + 48000 + TAIL * RATE);
  assert.deepEqual(cut.clips, [{ at: ratio(4), beats: ratio(2), zero: 1 }]);
  // A place between the lines of the finest grid.
  const [odd] = filesOf([{ at: 4 + 0.4 / 960, to: 6, from: 1_000_064 }], RATE, clock, 1e9, bars);
  assert.equal(odd.clips[0].at.value, 4); assert.ok(Math.abs(odd.clips[0].zero - (1 - 0.4 / 960 / 2)) < 1 / RATE);
});
test("a long recording is cut at bars, and its files go over into each other", () => {
  const most = 10 * RATE, all = filesOf([{ at: 5, to: 60, from: 1_000_064 }], RATE, clock, most, bars);
  assert.ok(all.length > 2 && all.every((c) => c.to - c.from <= most));
  all.forEach((c, i) => {
    const x = c.clips[0], next = all[i + 1]?.clips[0];
    assert.equal(c.from + Math.round(x.zero * RATE), 1_000_064 + clock.sampleAt(x.at.value) - clock.sampleAt(5), "each file is at its place");
    if (i) assert.equal(x.at.value % 4, 0);
    if (!next) return;
    const over = x.at.plus(x.beats).minus(next.at).value / 2;
    assert.ok(over >= 0.01 - 1e-9 && over < 0.011); assert.equal(x.fall, next.rise); assert.ok(Math.abs(x.fall! - over) < 1 / RATE);
  });
  assert.equal(all.at(-1)!.clips.at(-1)!.at.plus(all.at(-1)!.clips.at(-1)!.beats).value, 60);
  // One break does not matter for that.
  const broken = filesOf([{ at: 5, to: 30, from: 1_000_064 }, { at: 30, to: 60, from: 1_000_064 + 25 * 24000 + 128 }], RATE, clock, most, bars);
  assert.ok(broken.every((c) => c.to - c.from <= most && c.clips.length)); assert.equal(broken.flatMap((c) => c.clips).reduce((n, c) => n + Math.round((c.beats.value - (c.fall ?? 0) * 2) * 960), 0), 55 * 960);
  // Without any bar in reach it is cut as well.
  assert.ok(filesOf([{ at: 5, to: 60, from: 1_000_064 }], RATE, clock, most, []).every((c) => c.to - c.from <= most));
});
test("the first recording is a clip, and one beside it is another", () => {
  const one = add(SONG("audio { }"), take("audio/V.wv", 4, 8));
  assert.match(one, /2\.1 "audio\/V\.wv" \{ source_start: 1\.1s {2}length: 8\/4 \}|2\.1 "audio\/V\.wv" \{ source_start: 1\.1s {2}length: 2\/1 \}/);
  const two = add(one, take("audio/V 2.wv", 12, 4));
  assert.doesNotMatch(two, /takes/); assert.equal(clipsOfTrack(parse(two).file, read(two), "V").length, 2);
});
test("a recording over another one is a take, heard only where it was made", () => {
  const one = add(SONG("audio { }"), take("audio/V.wv", 4, 16)), two = add(one, take("audio/V 2.wv", 8, 4));
  assert.match(two, /take A \{ 2\.1 "audio\/V\.wv"/); assert.match(two, /take B \{ 3\.1 "audio\/V 2\.wv"/); assert.equal(compOf(two), "1.1 A 3.1 B 4.1 A");
  // It goes into a take that has nothing there.
  const three = add(two, take("audio/V 3.wv", 24, 4)); assert.equal(compOf(three), "1.1 A 3.1 B 4.1 A"); assert.match(three, /take A \{.*V 3\.wv/);
  const four = add(three, take("audio/V 4.wv", 10, 12)); assert.match(four, /take C/); assert.equal(compOf(four), "1.1 A 3.1 B 3.3 C 6.3 A");
});
test("each pass of a loop is a take, and the last one is heard as far as it goes", () => {
  const all = add(SONG("audio { }"), take("audio/V.wv", 4, 8), take("audio/V 2.wv", 4, 8), take("audio/V 3.wv", 4, 3));
  assert.equal(compOf(all), "2.1 C 2.4 B 4.1 _"); assert.equal(clipsOfTrack(parse(all).file, read(all), "V").length, 3);
});
test("a clip beside the takes is silent under a new recording", () => {
  const next = add(SONG('audio { 2.1 "audio/x.wv" }\n  takes {\n    take A { 9.1 "audio/a.wv" }\n    comp { 1.1 A }\n  }'), take("audio/V.wv", 8, 4));
  const x = clipsOfTrack(parse(next).file, read(next), "V").filter((c) => c.take === null).map((c) => [c.sounds.start.value, c.sounds.mute]);
  assert.deepEqual(x, [[4, false], [8, true], [12, false]]);
});
test("the sound of recordings moves inside of the clips, and tells how late it was", () => {
  const one = add(SONG("audio { }"), take("audio/V.wv", 4, 8), take("audio/V 2.wv", 4, 8)), file = parse(one).file, song = read(one), origin = { zero: 1, at: 4 };
  assert.deepEqual(clipsOfTrack(file, song, "V").map((c) => lateOf(song, c.sounds, origin)), [100, 100]);
  const both = edit(one, moveSound(one, file, song, "V", () => true, 0.018)), just = edit(one, moveSound(one, file, song, "V", (path) => path === "audio/V 2.wv", -0.05)), late = (s: string) => clipsOfTrack(parse(s).file, read(s), "V").map((c) => [c.sounds.start.value, lateOf(read(s), c.sounds, origin)]);
  assert.deepEqual(late(both), [[4, 118], [4, 118]]); assert.deepEqual(late(just), [[4, 100], [4, 50]]);
  assert.throws(() => moveSound(one, file, song, "V", () => true, -2)); assert.throws(() => moveSound(one, file, song, "V", () => false, 0.1));
});

test("short sounds are found in a noisy input, and what differs too much counts for nothing", () => {
  const rate = 48000, sound = chirp(rate), sent = Array.from({ length: COUNT }, (_, i) => Math.round(i * 0.6 * rate));
  let seed = 7;
  const noise = () => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647 - 0.5) * 0.02; };
  const heard = (late: (i: number) => number, level: number) => { const all = Float32Array.from({ length: sent.at(-1)! + rate }, noise); sent.forEach((s, i) => sound.forEach((v, k) => { all[s + late(i) + k] += v * level; })); return lateFrom(find(all, sent, rate)); };
  assert.deepEqual(heard(() => 5760, 0.2), { ms: 120 });
  assert.deepEqual(heard(() => 0, 0), { failed: "quiet" });
  assert.deepEqual(heard((i) => 2400 + i * 1200, 0.2), { failed: "apart" });
});
