// Pitch that is drawn by hand.
import assert from "node:assert/strict";
import test from "node:test";
import type { NoteCurve } from "../../engine/compiler/events.ts";
import { compile } from "../../engine/compiler/index.ts";
import { catalog } from "../scripts/songs.ts";
import { type Line, curveText, cutCurve, drawOn, flatOver, partOver, pointsOf, redraw, thin, valueAt, withAttribute } from "../src/edit/bend.ts";

/** The curve that the compiler reads from a text. */
function heard(text: string | null): NoteCurve | undefined {
  const { song, diagnostics } = compile(`tempo: 120\nmeter: 4/4\ntrack V { sound: SoraotoSynth.vocal_ah }\nsection A 1 { V { @1 c4${text ? `{ pitch_curve: ${text} }` : ""} | } }\narrangement { A }`, { catalog });
  assert.deepEqual(diagnostics.map((d) => d.message), [], text ?? "");
  return song.tracks[0].events[0].curve;
}
const draw = (f: (x: number) => number, from: number, to: number, steps = 200) => { let line: Line = []; for (let i = 0; i <= steps; i++) { const x = from + ((to - from) * i) / steps; line = drawOn(line, x, f(x)); } return line; };
const near = (curve: NoteCurve | undefined, f: (at: number) => number, from = 0, to = 1) => { for (let at = from; at <= to; at += 1 / 500) assert.ok(Math.abs(valueAt(curve, at) - f(at)) <= 0.05, `${at}: ${valueAt(curve, at)} is not ${f(at)}`); };

test("a line over some notes comes back within 5 cents", () => {
  const f = (x: number) => 60.5 + 1.5 * Math.sin(x * 3) + 0.4 * Math.sin(x * 11), line = draw(f, -0.5, 4.5, 700);
  for (const note of [{ at: 0, length: 1, pitch: 60 }, { at: 1, length: 0.5, pitch: 62 }, { at: 2, length: 2, pitch: 59 }]) {
    const text = curveText(redraw(pointsOf(undefined), partOver(line, note)));
    near(heard(text), (at) => f(note.at + at * note.length) - note.pitch);
  }
});
test("one note never has more than 64 points", () => {
  let seed = 1;
  const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 12; }, points = Array.from({ length: 900 }, (_, i) => ({ at: i / 899, value: noise() }));
  assert.equal(thin(points).length, 64);
  assert.ok(heard(curveText(points))!.length <= 65);
});
test("a new part stays inside of what was drawn", () => {
  const old = heard("curve { 0st -> 2st }"), part = partOver(draw(() => 61, 1, 2), { at: 0, length: 4, pitch: 60 }), next = heard(curveText(redraw(pointsOf(old), part)));
  near(next, (at) => 2 * at, 0, 0.245); near(next, () => 1, 0.25, 0.5); near(next, (at) => 2 * at, 0.505, 0.99);
});
test("the eraser gives a part or all of the pitch back", () => {
  const note = { at: 4, length: 2, pitch: 60 }, old = pointsOf(heard("curve { 1st:1 }"));
  near(heard(curveText(redraw(old, flatOver(5, 9, note)))), (at) => (at < 0.5 ? 1 : 0), 0, 0.49);
  assert.equal(valueAt(heard(curveText(redraw(old, flatOver(5, 9, note)))), 0.6), 0);
  assert.equal(curveText(redraw(old, flatOver(0, 9, note))), null);
  assert.deepEqual(flatOver(0, 4, note), []);
});
test("drawing back over a line", () => {
  let line: Line = [];
  for (const [x, y] of [[0, 1], [1, 1], [2, 1], [3, 1], [1.5, 5], [2.5, 7]]) line = drawOn(line, x, y);
  assert.deepEqual(line.map((p) => [p.x, p.y]), [[0, 1], [1, 1], [1.5, 5], [2.5, 7], [3, 1]]);
});
test("steps, eases and curves that begin later", () => {
  for (const text of ["curve { 0st:1 2st:1 }", "curve { 0st -> 2st ease_in_out }", "curve { 1st -> 0st:3 ease_in -1st }"]) {
    const old = heard(text), again = heard(curveText(pointsOf(old)));
    for (let at = 0.01; at < 1; at += 0.02) if (!old!.some((k) => Math.abs(k.at - at) < 0.005)) assert.ok(Math.abs(valueAt(old, at) - valueAt(again, at)) <= 0.05, `${text} ${at}`);
  }
});
test("a curve that is cut goes on in both notes", () => {
  const [a, b] = cutCurve(heard("curve { 0st -> 2st }"), 0.25);
  near(heard(a), (at) => 0.5 * at); near(heard(b), (at) => 0.5 + 1.5 * at);
  assert.deepEqual(cutCurve(undefined, 0.5), [null, null]);
});
test("other attributes stay as they are", () => {
  assert.equal(withAttribute("", "pitch_curve", "$a"), "{ pitch_curve: $a }");
  assert.equal(withAttribute("{gate:0.5}", "pitch_curve", "$a"), "{gate:0.5 pitch_curve: $a}");
  assert.equal(withAttribute("{ pitch_curve: curve { 0st }  gate: 0.5 }", "pitch_curve", "$a"), "{ pitch_curve: $a  gate: 0.5 }");
  assert.equal(withAttribute("{ pitch_curve: $b  gate: 0.5 }", "pitch_curve", null), "{ gate: 0.5 }");
  assert.equal(withAttribute("{ gate: 0.5  pitch_curve: $b }", "pitch_curve", null), "{ gate: 0.5 }");
  assert.equal(withAttribute("{ pitch_curve: $b }", "pitch_curve", null), "");
});
