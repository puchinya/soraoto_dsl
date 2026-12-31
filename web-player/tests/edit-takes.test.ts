// Edits takes and their comp, and turns them into clips which sound the same.
import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../scripts/songs.ts";
import { positionOf } from "../../engine/compiler/audio.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { buildPlan } from "../../engine/compiler/plan.ts";
import { type Ratio, ratio } from "../../engine/compiler/ratio.ts";
import type { AudioInfo } from "../../engine/compiler/song.ts";
import { secondsAt } from "../src/core/timing.ts";
import { clipsOf, placeText } from "../src/edit/audio.ts";
import { applied } from "../src/edit/check.ts";
import { type Row, addTake, assign, checkTake, dropTake, flattenTakes, flattened, foldClips, freshTake, moveTake, renameTake, rowsIn, setCross, setRows, setTake, takesOf } from "../src/edit/takes.ts";
import { type Change, textOf } from "../src/edit/text.ts";

const WHERE = { section: "A", track: "V" }, text = (at: Ratio) => placeText(at, ratio(4), ratio(1)), placeOf = (s: string) => positionOf(s, ratio(4), ratio(1), 4);
const info = (path: string): AudioInfo => ({ sha256: path.replace(/\W/g, "").padEnd(64, "0").slice(0, 64), sampleRate: 48000, channels: 1, frames: 480_000 });
const SONG = (part: string, top = "tempo: 120", more = "") => `${top}\ntrack V { }\nsection A 4 {\n  ${more}\n  V {\n    ${part}\n  }\n}\n`;
const TAKES = (comp: string, more = "") => SONG(`takes {\n      take A { 1.1 "audio/a.wv" }\n      take B { 1.1 "audio/b.wv" { gain: -2db } }\n      ${more}comp { ${comp} }\n    }`);
function read(source: string) { const { song, diagnostics } = compile(source, { catalog, audio: info }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), [], source); return song; }
const edit = (source: string, changes: Change[]) => { const next = applied(source, changes); read(next); return next; }, compOf = (source: string) => /comp \{.*\}/.exec(source)?.[0], rows = (source: string) => rowsIn(takesOf(parse(source).file, { section: "A", track: "V" })!, placeOf), show = (list: readonly Row[]) => list.map((r) => `${text(r.at)} ${r.take ?? "_"}`).join(" ");

test("a take is heard between two places, and the rest stays", () => {
  const now = rows(TAKES("1.1 A 2.1 B 3.1 A"));
  assert.equal(show(assign(now, "B", ratio(2), ratio(6))), "1.1 A 1.3 B 3.1 A");
  assert.equal(show(assign(now, "A", ratio(4), ratio(8))), "1.1 A");
  assert.equal(show(assign(now, null, ratio(5), ratio(6))), "1.1 A 2.1 B 2.2 _ 2.3 B 3.1 A");
  assert.equal(show(assign(now, "B", ratio(10), null)), "1.1 A 2.1 B 3.1 A 3.3 B");
  assert.equal(show(rows(TAKES("2.1 B"))), "1.1 _ 2.1 B", "it is silent before the first line");
});
test("the comp, the takes and the crossfade change in the text", () => {
  const source = TAKES("1.1 A 2.1 B");
  assert.equal(compOf(edit(source, setRows(source, WHERE, assign(rows(source), null, ratio(0), ratio(2)), text))), "comp { 1.3 A  2.1 B }");
  assert.equal(compOf(edit(source, setRows(source, WHERE, [{ at: ratio(0), take: null }], text))), "comp { 1.1 _ }");
  const more = edit(source, addTake(source, WHERE, "C", '1.1 "audio/c.wv"'));
  assert.match(more, /take B .*\n {6}take C \{ 1\.1 "audio\/c\.wv" \}\n {6}comp/);
  const named = edit(source, renameTake(source, WHERE, "B", "Best"));
  assert.match(named, /take Best \{/); assert.equal(compOf(named), "comp { 1.1 A 2.1 Best }");
  assert.throws(() => renameTake(source, WHERE, "B", "A"));
  const less = edit(source, dropTake(source, WHERE, "B", rows(source), text));
  assert.doesNotMatch(less, /take B/); assert.equal(compOf(less), "comp { 1.1 A  2.1 _ }");
  assert.match(edit(source, moveTake(source, WHERE, "A", ["1.2"])), /take A \{ 1\.2 "audio\/a\.wv" \}/);
  assert.match(edit(source, setTake(source, WHERE, "A", "gain", "3db")), /a\.wv" \{ gain: 3db \}/);
  const cross = edit(source, setCross(source, WHERE, "20ms"));
  assert.match(cross, /crossfade: 20ms\n {6}comp/); assert.match(edit(cross, setCross(cross, WHERE, "0ms")), /crossfade: 0ms/); assert.equal(edit(cross, setCross(cross, WHERE, null)), source);
  assert.deepEqual([freshTake(["A", "C"]), checkTake("A", ["A"]), checkTake("a b", []), checkTake("_", []), checkTake("Best", ["A"])], ["B", "taken", "wrong", "wrong", null]);
});
test("a section that takes its part from another one gets its own takes", () => {
  const source = `${TAKES("1.1 A")}section B = A { }\n`, part = { section: "B", track: "V" };
  const next = edit(source, setRows(source, part, [{ at: ratio(0), take: "B" }], text));
  assert.equal(next.slice(0, next.indexOf("section B")), source.slice(0, source.indexOf("section B")));
  assert.match(next.slice(next.indexOf("section B")), /take A[^]*comp \{ 1\.1 B \}/);
});
test("clips become takes, each row its own", () => {
  const source = SONG('audio {\n      1.1 "audio/a.wv"\n      1.1 "audio/b.wv"\n      3.1 "audio/c.wv"\n    }');
  const some = edit(source, foldClips(source, WHERE, [[0], [1]]));
  assert.deepEqual(clipsOf(parse(some).file, { section: "A", track: "V" }).map((c) => textOf(some, c)), ['3.1 "audio/c.wv"']); assert.equal(compOf(some), "comp { 1.1 A }");
  const all = edit(source, foldClips(source, WHERE, [[0, 2], [1]]));
  assert.doesNotMatch(all, /audio \{/); assert.match(all, /take A \{ 1\.1 "audio\/a\.wv" {2}3\.1 "audio\/c\.wv" \}/);
});
test("flat takes sound like the comp", () => {
  const plan = (source: string) => { const song = read(source); return buildPlan(song, Object.values(catalog)).plan; };
  for (const [top, more, comp, extra] of [["tempo: 120", "", "1.1 A 2.1 B 3.2 _ 4.1 A", ""], ["tempo: 120", "", "1.1 A 1.3 B 2.1 A", "crossfade: 40ms\n      "], ["tempo: 120", "", "1.2 A 2.1 B", "crossfade: 0ms\n      "], ["tempo: 60", "tempo { 60 -> 110 | % | % | % | }", "1.1 B 2.3 A", ""]]) {
    const source = TAKES(comp, extra).replace("tempo: 120", top).replace("section A 4 {\n  \n", `section A 4 {\n  ${more}\n`), song = read(source), made = song.tracks[0].comps[0];
    const lines = flattened(song, song.sections[0].start, made, (c) => textOf(source, c.sources[0]), text), flat = edit(source, flattenTakes(source, WHERE, lines));
    assert.doesNotMatch(flat, /takes/);
    const [a, b] = [plan(source), plan(flat)].map((p) => p.clips as unknown as unknown[][]);
    // Where each clip begins and ends, in seconds of the song and of its file, within a tick. The rest is the same.
    const heard = (list: typeof a) => list.map(([, file, at, long, from, to, gain, , , rise, fall]) => { const start = secondsAt(song, at as number), end = Math.min(start + (to as number) - (from as number), long === null ? Infinity : secondsAt(song, (at as number) + (long as number))); return { times: [start, end, from as number, ...((rise as number[] | null) ?? [0]), ...((fall as number[] | null) ?? [0])], rest: [file, gain] }; });
    const [one, two] = [heard(a), heard(b)];
    assert.deepEqual(two.map((x) => x.rest), one.map((x) => x.rest), `${comp}\n${flat}`);
    one.forEach((x, n) => { assert.equal(two[n].times.length, x.times.length); x.times.forEach((v, k) => assert.ok(Math.abs(v - two[n].times[k]) < 0.0012, `${comp}, clip ${n}: ${x.times} is not ${two[n].times}\n${flat}`)); });
  }
});
