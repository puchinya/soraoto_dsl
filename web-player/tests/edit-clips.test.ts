// Cuts audio clips and joins them again: what sounds stays where it was.
import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../scripts/songs.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { placeIn } from "../../engine/compiler/plan.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import type { AudioInfo } from "../../engine/compiler/song.ts";
import { beatsOf, takenIn } from "../src/core/timing.ts";
import { clipsOf, placeText } from "../src/edit/audio.ts";
import { applied } from "../src/edit/check.ts";
import { type Peaks, type Piece, type Placed, clipText, crossing, cut, fine, follows, joined, louder, moved, muted, numbersOf, peakIn, putPieces, repeated, soundsIn, turned, within } from "../src/edit/clips.ts";
import { textOf } from "../src/edit/text.ts";

const info: AudioInfo = { sha256: "0".repeat(64), sampleRate: 48000, channels: 1, frames: 480_000 }, WHERE = { section: "A", track: "V" };
const SONG = (clips: string, top = "tempo: 60", more = "") => `${top}\ntrack V { }\nsection A 4 {\n  ${more}\n  V {\n    audio {\n      ${clips}\n    }\n  }\n}\n`;
function read(source: string) {
  const { song, diagnostics } = compile(source, { catalog, audio: () => info });
  assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), [], source);
  const placed: Placed[] = clipsOf(parse(source).file, { section: "A", track: "V" }).map((clip, n) => { const sounds = song.tracks[0].clips.find((c) => c.sources[0].from === clip.from)!; return { n, at: sounds.start, beats: beatsOf(song, sounds), sounds }; });
  return { song, placed, texts: clipsOf(parse(source).file, { section: "A", track: "V" }).map((c) => textOf(source, c)) };
}
const said = (list: readonly Piece[]) => list.map((p) => ({ at: placeText(p.at, ratio(4), ratio(1)), settings: p.settings }));
const put = (source: string, jobs: Map<number, readonly Piece[]>) => applied(source, putPieces(source, WHERE, new Map([...jobs].map(([n, l]) => [n, said(l)]))));
/** Which place of the file sounds at some beats. */
function sounding(source: string, beats: readonly number[]) { const { song, placed } = read(source); return beats.map((b) => placed.filter((p) => b >= p.at.value && b < p.at.value + p.beats).map((p) => +placeIn(p.sounds, takenIn(song, p.sounds, b - p.at.value)).toFixed(2))); }
const BEATS = Array.from({ length: 31 }, (_, i) => i / 2 + 0.13);

test("a clip that is cut sounds as before", () => {
  for (const [clip, top, more] of [
    ['1.1 "a.wv"'], ['1.2 "a.wv" { source_start: 1s  source_end: 9s }'], ['1.1 "a.wv" { reverse: true  source_start: 1s  length: 7/4 }'], ['1.1 "a.wv" { stretch: 1.25  transpose: 2st }'], ['1.1 "a.wv" { source_tempo: 90 }'],
    ['1.1 "a.wv" { length: 5/2 }', "tempo: 60", "tempo { 60 -> 110 | % | % | % | }"],
    ['1.1 "a.wv" { source_end: 2s  loop { repeat: 5 } }'], ['1.1 "a.wv" { source_start: 1s  source_end: 5s  loop { source_start: 2s  source_end: 4s  repeat: 4 } }'], ['1.1 "a.wv" { source_start: 1s  source_end: 5s  reverse: true  loop { source_start: 2s  source_end: 4s  repeat: 4 } }'],
    ['1.1 "a.wv" { warp { 1.2s: 1/4  3.1s: 3/4  10s: 10/4 } }'], ['1.1 "a.wv" { source_start: 1s  warp { 2.2s: 1/4  4.1s: 3/4 } }'], ['1.1 "a.wv" { reverse: true  source_tempo: 70  warp { 8.8s: 1/4  6.9s: 3/4 } }'], ['1.1 "a.wv" { warp { 1.2s: 1/4  3.1s: 3/4 } }', "tempo: 60", "tempo { 60 -> 70 | % | % | % | }"],
    ['1.1 "a.wv" { source_end: 2s  loop { repeat: 5 }  warp { 1.2s: 1/4  2s: 2/4 } }'], ['1.1 "a.wv" { source_start: 1s  source_end: 5s  loop { source_start: 2s  source_end: 4s  repeat: 4 }  warp { 2s: 1/4  3.3s: 2/4  4s: 3/4 } }'], ['1.1 "a.wv" { source_start: 1s  source_end: 5s  reverse: true  loop { source_start: 2s  source_end: 4s  repeat: 4 }  warp { 4s: 1/4  3.3s: 2/4  2s: 3/4 } }'],
    ['1.1 "a.wv" { length: 13/4  loop { source_start: 1s  source_end: 4s  repeat: infinite } }'],
  ] as const) {
    const source = SONG(clip, top, more), { song, placed: [one] } = read(source), want = sounding(source, BEATS);
    for (const spots of [[2], [0.5, 3.25], [1, 2, 3, 4, 5, 6], [4.75], [6.5, 7.25]]) {
      const next = put(source, new Map([[0, cut(song, one, spots.map((x) => one.at.plus(fine(x))))]])), got = sounding(next, BEATS);
      got.forEach((g, i) => assert.ok(g.length === want[i].length && g.every((x, k) => Math.abs(x - want[i][k]) < 0.011), `${clip} cut at ${spots}, beat ${BEATS[i]}: ${g} is not ${want[i]}\n${next}`));
    }
  }
});
test("a cut writes no more than it needs", () => {
  const source = SONG('1.1 "a.wv" { gain: -3db  fade_in { duration: 0.5s }  fade_out { duration: 1s  curve: ease_in } }'), { song, placed: [one] } = read(source);
  assert.deepEqual(read(put(source, new Map([[0, cut(song, one, [ratio(4)])]]))).texts, ['1.1 "a.wv" { gain: -3db  fade_in { duration: 0.5s }  length: 1/1 }', '2.1 "a.wv" { gain: -3db  fade_out { duration: 1s  curve: ease_in }  source_start: 4s }']);
  // A fade is never longer than its piece.
  assert.match(put(source, new Map([[0, cut(song, one, [ratio(1, 4), ratio(19, 2)])]])), /1\.1 "a\.wv" \{ gain: -3db {2}fade_in \{ duration: 0\.25s \} {2}length: 1\/16 \}[^]*fade_out \{ duration: 0\.5s/);
  assert.deepEqual(cut(song, one, [ratio(0), ratio(10), ratio(12)]).length, 1, "a cut at the ends does nothing");
});
test("a range keeps, drops and changes only its part", () => {
  const source = SONG('1.1 "a.wv"\n      3.1 "b.wv"'), { song, placed: [one] } = read(source), range = { from: ratio(2), to: ratio(4) }, parts = cut(song, one, [range.from, range.to]), inside = within(parts, range);
  assert.deepEqual([parts.length, inside.length, inside[0].from, inside[0].to], [3, 1, 2, 4]);
  assert.deepEqual(read(put(source, new Map([[0, inside]]))).texts, ['1.3 "a.wv" { source_start: 2s  length: 1/2 }', '3.1 "b.wv"']);
  assert.deepEqual(read(put(source, new Map([[0, parts.filter((p) => !inside.includes(p)).map((p) => (p.at.value >= 4 ? moved(p, p.at.minus(ratio(2))) : p))]]))).texts, ['1.1 "a.wv" { length: 1/2 }', '1.3 "a.wv" { source_start: 4s }', '3.1 "b.wv"']);
  assert.equal(read(put(source, new Map([[0, parts.map((p) => (inside.includes(p) ? louder(p, -6) : p))]]))).texts[1], '1.3 "a.wv" { source_start: 2s  length: 1/2  gain: -6db }');
  assert.equal(read(put(source, new Map([[0, parts.map((p) => (inside.includes(p) ? muted(p, true) : p))]]))).texts[1], '1.3 "a.wv" { source_start: 2s  length: 1/2  mute: true }');
  const back = put(source, new Map([[0, parts.map((p) => (inside.includes(p) ? turned(p, one.sounds) : p))]]));
  assert.equal(read(back).texts[1], '1.3 "a.wv" { source_start: 2s  reverse: true  source_end: 4s }');
  assert.deepEqual(sounding(back, [1.5, 2.5, 3.5, 4.5]), [[1.5], [3.5], [2.5], [4.5]]);
});
test("reversing twice brings a clip back, and changes the sides of its fades", () => {
  const source = SONG('1.1 "a.wv" { source_start: 1s  length: 1/1  fade_in { duration: 0.2s } }'), a = read(source), back = put(source, new Map([[0, cut(a.song, a.placed[0], []).map((p) => turned(p, a.placed[0].sounds))]]));
  assert.equal(read(back).texts[0], '1.1 "a.wv" { source_start: 1s  reverse: true  source_end: 5s  fade_out { duration: 0.2s } }');
  const b = read(back), again = put(back, new Map([[0, cut(b.song, b.placed[0], []).map((p) => turned(p, b.placed[0].sounds))]]));
  assert.deepEqual(sounding(again, BEATS), sounding(source, BEATS));
});
test("some clips go while others are cut, and the numbers follow", () => {
  const source = SONG('1.1 "a.wv"\n      2.1 "b.wv"\n      3.1 "c.wv"'), { song, placed } = read(source), jobs = new Map<number, Piece[]>([[0, cut(song, placed[0], [ratio(1), ratio(2)])], [1, []], [2, cut(song, placed[2], [ratio(9)])]]);
  assert.deepEqual(read(put(source, jobs)).texts.map((x) => x.slice(0, 10)), ['1.1 "a.wv"', '1.2 "a.wv"', '1.3 "a.wv"', '3.1 "c.wv"', '3.2 "c.wv"']);
  assert.deepEqual([...numbersOf(jobs, 3).values()], [[0, 1, 2], [], [3, 4]]);
  assert.match(applied(source, putPieces(source, WHERE, new Map(), ['4.1 "d.wv"'])), /3\.1 "c\.wv"\n {6}4\.1 "d\.wv"\n {4}\}/);
});
test("the parts of one sound become one clip again", () => {
  for (const clip of ['1.1 "a.wv" { gain: 2db }', '1.1 "a.wv" { reverse: true  source_start: 1s  fade_out { duration: 0.5s } }', '1.1 "a.wv" { length: 6/4 }', '1.1 "a.wv" { source_tempo: 80  source_end: 8s }']) {
    const source = SONG(clip), one = read(source), next = put(source, new Map([[0, cut(one.song, one.placed[0], [ratio(2), ratio(5, 2)])]])), three = read(next), got = joined(three.song, three.placed);
    assert.ok(got, next); assert.deepEqual([got.keep, got.drop], [0, [1, 2]]);
    const whole = applied(next, putPieces(next, WHERE, new Map<number, { at: string; settings: typeof got.settings }[]>([[0, [{ at: "1.1", settings: got.settings }]], [1, []], [2, []]])));
    assert.deepEqual(sounding(whole, BEATS), sounding(source, BEATS)); assert.equal(read(whole).texts.length, 1);
    assert.equal(read(whole).placed[0].sounds.fadeOut?.seconds, one.placed[0].sounds.fadeOut?.seconds);
  }
  const no = (clips: string) => { const { song, placed } = read(SONG(clips)); return joined(song, placed); };
  assert.equal(no('1.1 "a.wv" { length: 1/2 } 1.3 "a.wv" { source_start: 3s }'), null); assert.equal(no('1.1 "a.wv" { length: 1/2 } 1.3 "a.wv" { source_start: 2s gain: 1db }'), null); assert.equal(no('1.1 "a.wv"'), null);
  const { song, placed: [a, b] } = read(SONG('1.1 "a.wv" { length: 1/2 } 1.3 "a.wv" { source_start: 2s gain: 1db }')); assert.ok(follows(song, a, b)); assert.ok(!follows(song, b, a));
});
test("two clips cross where both sound", () => {
  const { song, placed } = read(SONG('1.1 "a.wv" { source_end: 4s fade_in { duration: 3s } } 1.4 "a.wv" { source_end: 5s }'));
  assert.deepEqual([...crossing(song, placed)!], [[0, [["fade_out.duration", "1s"], ["fade_out.curve", "equal_power"]]], [1, [["fade_in.duration", "1s"], ["fade_in.curve", "equal_power"]]]]);
  const apart = read(SONG('1.1 "a.wv" { source_end: 2s } 1.4 "a.wv"')); assert.equal(crossing(apart.song, apart.placed), null); assert.equal(crossing(apart.song, apart.placed.slice(1)), null);
});
test("a clip repeats what it plays", () => {
  const source = SONG('1.1 "a.wv" { source_start: 1s  length: 1/2 }'), { song, placed: [one] } = read(source), [p] = cut(song, one, []), again = put(source, new Map([[0, [repeated(p, one.sounds, 3)]]]));
  assert.equal(read(again).texts[0], '1.1 "a.wv" { source_start: 1s  source_end: 3s  loop { repeat: 3 } }'); assert.equal(read(again).placed[0].beats, 6);
  const three = read(again), [q] = cut(three.song, three.placed[0], []);
  assert.equal(read(put(again, new Map([[0, [repeated(q, three.placed[0].sounds, 1)]]]))).texts[0], '1.1 "a.wv" { source_start: 1s  source_end: 3s }');
  assert.match(put(again, new Map([[0, [repeated(q, three.placed[0].sounds, Infinity, ratio(8))]]])), /loop \{ repeat: infinite \} {2}length: 2\/1/);
});
test("silence is found in the level of a file", () => {
  // 10 s with sound from 1 to 2, from 2.03 to 3 and from 5 to 6.
  const step = 64, size = 48000 * 10 / step, level = Float32Array.from({ length: size }, (_, i) => { const t = (i * step) / 48000; return (t >= 1 && t < 2) || (t >= 2.03 && t < 3) || (t >= 5 && t < 6) ? 0.5 : 0.001; }), peaks: Peaks = { rate: 48000, step, channels: [{ low: level.map((x) => -x), high: level }] };
  assert.equal(peakIn(peaks, 0, 0.9).toFixed(3), "0.001"); assert.equal(peakIn(peaks, 0, 1.1), 0.5);
  const quiet = { level: -24, least: 0.06, before: 0.01, after: 0.02 }, near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.012, `${a} is not ${b}`), found = (clip: string, q = quiet) => { const { song, placed: [one] } = read(SONG(clip)); return soundsIn(song, one, peaks, q); };
  const [x, y, more] = found('1.1 "a.wv"'); assert.equal(more, undefined); near(x.from.value, 0.99); near(x.to.value, 3.02); near(y.from.value, 4.99); near(y.to.value, 6.02);
  assert.equal(found('1.1 "a.wv"', { ...quiet, least: 0, before: 0, after: 0 }).length, 3);
  assert.equal(found('1.1 "a.wv" { gain: -30db }').length, 0, "the level is that of the clip");
  const [back] = found('1.2 "a.wv" { reverse: true }'); near(back.from.value, 1 + 3.99);
  const [slow] = found('1.1 "a.wv" { stretch: 2 }'); near(slow.from.value, 1.99);
});
test("a clip text gets its settings alone", () => {
  assert.equal(clipText('1.1 "a.wv" // the best', "2.1", [["gain", "1db"]]), '2.1 "a.wv" { gain: 1db }');
  assert.equal(clipText('1.1 "a.wv" { gain: $loud /* as it was */ }', null, [["mute", "true"]]), '1.1 "a.wv" { gain: $loud  mute: true /* as it was */ }');
});
test("the markers of a clip follow what is made of it", () => {
  const near = (got: number[][], want: number[][], why: string) => got.forEach((g, i) => assert.ok(g.length === want[i].length && g.every((x, k) => Math.abs(x - want[i][k]) < 0.011), `${why}, beat ${BEATS[i]}: ${g} is not ${want[i]}`));
  for (const clip of ['1.1 "a.wv" { warp { 1.2s: 1/4  3.1s: 3/4  10s: 10/4 } }', '1.1 "a.wv" { warp { 1.2s: 1/4  3.1s: 3/4 } }', '1.1 "a.wv" { reverse: true  warp { 8.8s: 1/4  6.9s: 3/4 } }']) {
    const source = SONG(clip), { song, placed: [one] } = read(source), want = sounding(source, BEATS), apart = put(source, new Map([[0, cut(song, one, [ratio(2), ratio(3), ratio(7)])]])), now = read(apart), j = joined(now.song, now.placed)!;
    const back = applied(apart, putPieces(apart, WHERE, new Map([[j.keep, [{ at: null, settings: j.settings }]], ...j.drop.map((n) => [n, []] as [number, []])])));
    near(sounding(back, BEATS), want, `joined ${clip}`); assert.equal(read(back).placed.length, 1);
    assert.equal(read(back).placed[0].sounds.warp!.length, one.sounds.warp!.length, `a join leaves no marker behind\n${back}`);
    // Backwards, the sounds are as far from the end as they were from the start.
    const turn = put(source, new Map([[0, cut(song, one, []).map((p) => turned(p, one.sounds))]])), end = one.beats;
    BEATS.filter((b) => b < end).forEach((b) => { const [[x], [y]] = [sounding(source, [b])[0], sounding(turn, [end - b])[0]].map((l) => l); assert.ok(Math.abs(x - y) < 0.03, `${clip} at ${b}: ${x} and ${y}\n${turn}`); });
  }
  const source = SONG('1.1 "a.wv" { length: 1/2  warp { 1.2s: 1/4  3.1s: 3/4 } }'), { song, placed: [one] } = read(source);
  assert.deepEqual(read(put(source, new Map([[0, cut(song, one, []).map((p) => repeated(p, one.sounds, 3))]]))).texts, ['1.1 "a.wv" { warp { 1.2s: 1/4  2.15s: 1/2 }  source_end: 2.15s  loop { repeat: 3 } }']);
  const many = applied(source, putPieces(source, WHERE, new Map([[0, [{ at: null, settings: [["warp", "{ 1s: 1/8  2s: 1/4  3s: 3/8  4s: 1/2  5s: 5/8 }"]] }]]])));
  assert.ok(many.includes('      1.1 "a.wv" { length: 1/2  warp {\n        1s: 1/8  2s: 1/4  3s: 3/8  4s: 1/2\n        5s: 5/8\n      } }\n'), many);
});
