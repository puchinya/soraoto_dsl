// Moves the points of automation curves, as the lane below the piano roll does.
import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import { catalog } from "../scripts/songs.ts";
import { type Dot, curveText, lineOf, numberOf, putLine } from "../src/edit/curve.ts";
import { patch } from "../src/edit/text.ts";

const song = (curve: string, more = "") => `tempo: 120\nlet level = -6db\ntrack Lead { sound: SoraotoSynth.ep_keys }\nsection A 4 {\n  Lead { @1 c4 | %*3 | }\n  ${curve}\n}\n${more}`;
const read = (source: string, target = "Lead.gain", unit = "db", section = "A") => lineOf(source, parse(source).file, section, target, 4, ratio(4), unit);
const brief = (source: string, target?: string, unit?: string) => read(source, target, unit)?.dots.map((d) => [d.at.value, d.value, ...(d.ease === "linear" ? [] : [d.ease])]);
/** The curve as the engine plays it, at some places. */
const segments = (source: string) => { const made = compile(source, { catalog }); assert.deepEqual(made.diagnostics.filter((d) => d.severity === "error"), []); return made.song!.channels.find((c) => c.name === "Lead")!.automation.filter((a) => a.target.kind === "gain").flatMap((a) => a.segments); };
function edit(source: string, change: (dots: Dot[]) => Dot[], section = "A") {
  const { file } = parse(source), line = read(source, undefined, undefined, section)!, next = patch(source, putLine(source, file, section, "Lead.gain", line, change([...line.dots])));
  const after = read(next, undefined, undefined, section)!, last = after.dots.at(-1)!;
  assert.equal(last.at.value, 16);
  segments(next);
  return next;
}
const to = (n: number, text: string) => (dots: Dot[]) => dots.map((d, i) => (i === n ? { ...d, text, value: numberOf(text) } : d));

test("numbers and their units", () => {
  assert.deepEqual([numberOf("-6db", "db"), numberOf("4khz", "hz"), numberOf("20ms", "seconds"), numberOf("0.5", "norm"), numberOf("+2st", "semitone")], [-6, 4000, 0.02, 0.5, 2]);
  for (const [text, unit] of [["$level", "db"], ["6", "db"], ["6db", "norm"], ["10cent", "semitone"]]) assert(Number.isNaN(numberOf(text, unit)), text);
});

test("points of a written curve", () => {
  assert.deepEqual(brief(song("")), []);
  assert.deepEqual(brief(song("Lead.gain: -6db")), [[0, -6], [16, -6]]);
  assert.deepEqual(brief(song("Lead.gain { -12db -> -6db:3 ease_in  -6db -> 0db }")), [[0, -12, "ease_in"], [12, -6], [16, 0]]);
  assert.deepEqual(brief(song("Lead.gain { -12db | -6db -> 0db | }")), [[0, -12], [4, -12], [4, -6], [8, 0], [16, 0]]);
  assert.equal(brief(song("Lead.gain { @4 -6db 0db:3 | %*2 | ~ | }"))!.length, 13);
  assert.deepEqual(brief(song("Lead.gain { ( -6db -> 0db | )*2 }"))!.map((d) => d[0]), [0, 4, 4, 8, 16]);
  assert.deepEqual(brief(song("Lead.dynamics { p -> f }"), "Lead.dynamics", "norm"), [[0, 0.35], [16, 0.85]]);
  // Only the text can show these.
  for (const curve of ["Lead.gain: $level", "Lead.gain { $level -> 0db }", "Lead.gain { ~ | -6db | }", "Lead.gain { @4 0db:5 | }"]) assert.equal(read(song(curve)), null, curve);
});

test("the points are where the engine plays them", () => {
  for (const curve of ["{ -12db | -6db -> 0db | }", "{ @4 -6db 0db:3 | %*2 | ~ | }", "{ -12db -> -6db:3 ease_in  -6db -> 0db }", "{ @8t -6db -> 0db:3 -3db:9 | }"]) {
    const source = song(`Lead.gain ${curve}`), dots = read(source)!.dots, last = dots.at(-1)!;
    for (const s of segments(source)) if (s.from.value < 16) assert(dots.some((d) => d.at.compare(s.from) === 0 && d.value === s.a), `${curve} ${s.from}`);
    assert.equal(last.at.value, 16);
  }
});

test("a new value keeps the way the curve is written", () => {
  assert.match(edit(song("Lead.gain { -12db | -6db -> 0db ease_in | 0db | }"), to(3, "-1db")), /Lead\.gain \{ -12db \| -6db -> -1db ease_in \| -1db -> 0db \| \}/);
  assert.match(edit(song("Lead.gain { @4 -12db:3 -6db | -6db -> 0db:4 | }"), to(0, "-9db")), /\{ @4 -9db -> -12db:3 -6db \| -6db -> 0db:4 \| \}/);
  assert.match(edit(song("Lead.gain { -6db -> 0db }"), (d) => [{ ...d[0], ease: "ease_out" }, d[1]]), /\{ -6db -> 0db ease_out \}/);
  assert.match(edit(song("Lead.gain { -12db -> -6db | -6db -> 0db | 0db | 0db | }"), to(1, "-9db")), /\{ -12db -> -9db \| -9db -> 0db \| 0db \| 0db \| \}/);
  // A bar that plays twice cannot change once.
  assert.match(edit(song("Lead.gain { -6db -> 0db | % | 0db | 0db | }"), to(1, "-3db")), /\{ -6db -> -3db {2}-6db -> 0db {2}0db {2}0db \}/);
});

test("points come, move and go", () => {
  const at = (n: number, d = 1) => ratio(n, d), dot = (t: ReturnType<typeof ratio>, text: string, ease = "linear"): Dot => ({ at: t, value: numberOf(text), text, ease });
  const first = edit(song(""), () => [dot(at(0), "0db"), dot(at(3), "-6db"), dot(at(16), "0db")]);
  assert.match(first, /\n {2}Lead\.gain \{ 0db -> -6db:3 {2}-6db -> 0db:13 \}\n/);
  assert.match(edit(first, (d) => [d[0], { ...d[1], at: at(7, 2) }, d[2]]), /\{ 0db -> -6db:7 {2}-6db -> 0db:25 \}/);
  assert.match(edit(first, (d) => [d[0], d[2]]), /Lead\.gain \{ 0db \}/);
  assert.match(edit(song("Lead.gain: -6db"), (d) => [d[0], dot(at(8), "0db"), d[1]]), /Lead\.gain \{ -6db -> 0db {2}0db -> -6db \}/);
  // Two points at one time are a jump, and a point that nothing comes from is left out.
  assert.equal(curveText([dot(at(0), "0db"), dot(at(4), "0db"), dot(at(4), "-6db"), dot(at(4), "-9db"), dot(at(16), "-9db")]), "{ 0db:1  -9db:3 }");
  assert.equal(curveText([dot(at(0), "0db", "ease_in"), dot(at(4, 3), "-6db", "step"), dot(at(4), "0db")]), "{ 0db -> -6db:1 ease_in  -6db -> 0db:2 step }");
});

test("a section keeps the curve of the one it is based on", () => {
  const source = song("Lead.gain { -6db -> 0db }", "section B = A {\n}\n"), line = read(source, undefined, undefined, "B")!;
  assert.deepEqual([line.own, line.dots.length], [false, 2]);
  const next = edit(source, to(1, "-3db"), "B");
  assert.match(next, /Lead\.gain \{ -6db -> 0db \}[^]*section B = A \{\n {2}Lead\.gain \{ -6db -> -3db \}\n\}/);
});
