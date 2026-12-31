// Moves sounds of audio clips with markers.
import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../scripts/songs.ts";
import { compile } from "../../engine/compiler/index.ts";
import { buildPlan } from "../../engine/compiler/plan.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import { beatsOf } from "../src/core/timing.ts";
import { fine, warpText } from "../src/edit/clips.ts";
import { type Knot, beatIn, eased, evened, heardOf, held, hitsIn, isEnd, knotsOf, pinned, pinsOf, pulled, slid, unpinned, warped } from "../src/edit/warp.ts";

const info = { sha256: "0".repeat(64), sampleRate: 48000, channels: 1, frames: 384_000 };
function read(settings = "", tempo = "tempo: 120", more = "") { const { song, diagnostics } = compile(`${tempo}\ntrack V { }\nsection A 4 { ${more} V { audio { 1.1 "a.wv" { ${settings} } } } }`, { catalog, audio: () => info }); assert.deepEqual(diagnostics.map((d) => d.message), []); return { song, c: song.tracks[0].clips[0] }; }
const said = (c: ReturnType<typeof read>["c"], knots: readonly Knot[]) => warpText(pinsOf(c, knots)), near = (a: number, b: number, by = 0.002) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
/** What was made is a song without mistakes, and is what it says. */
function check({ song, c }: ReturnType<typeof read>, knots: readonly Knot[], settings = "", tempo?: string, more?: string) { const next = read(`${settings} ${knots.length ? `warp ${said(c, knots)}` : ""}`, tempo, more), built = buildPlan(next.song, Object.values(catalog)); assert.deepEqual(built.problems.map((p) => p.message), []); near(beatsOf(next.song, next.c), beatsOf(song, warped(c, knots))); return built; }

test("a new marker moves nothing, and the end of the clip stays", () => {
  const one = read(), { song, c } = one, { knots, place } = pinned(song, c, [], 0.527);
  near(place, 0.527, 3e-4); assert.equal(knots.length, 2); assert.ok(isEnd(song, c, knots, knots[1]));
  assert.equal(check(one, knots).audio[0].change, undefined, "the sound is that of the file");
  const { knots: next, stopped } = pulled(song, c, knots, place, ratio(5, 4)); assert.equal(stopped, false);
  assert.match(said(c, next)!, /^\{ 0\.52\d+s: 5\/16 {2}8s: 4\/1 \}$/); near(beatsOf(song, warped(c, next)), 16); check(one, next);
  assert.deepEqual(unpinned(song, c, next, place), [], "without it the clip is as before");
  assert.equal(said(c, eased(song, c, next, place)), said(c, knots));
  assert.ok(Number.isNaN(pinned(song, c, [], 0.001).place), "the start is fixed already");
  assert.equal(pinned(song, c, next, place + 0.01).knots.length, 2, "two markers are not in one place");
});
test("a marker stops before a part gets too short or too long", () => {
  for (const [settings, tempo, more] of [["", "tempo: 120"], ["reverse: true", "tempo: 97"], ["source_tempo: 110", "tempo: 100"], ["", "tempo: 100", "tempo { 90 -> 120 | % | 100 | % | }"]] as const) {
    const one = read(settings, tempo, more), { song, c } = one, a = pinned(song, c, [], 2), b = pinned(song, c, a.knots, 3);
    for (const beat of [0, 100]) { const { knots, stopped } = pulled(song, c, b.knots, a.place, fine(beat)); assert.equal(stopped, true); check(one, knots, settings, tempo, more); }
  }
});
test("a marker goes to another sound without moving it", () => {
  const { song, c } = read(), { knots, place } = pinned(song, c, [], 2), next = pulled(song, c, knots, place, fine(4.5)).knots, before = beatIn(song, c, next, 1.5), to = slid(song, c, next, place, before);
  near(to.place, 1.5); near(beatIn(song, c, to.knots, to.place), before); assert.equal(slid(song, c, next, place, 400).place, place);
});
test("a loop hears a marker in each pass", () => {
  const { song, c } = read("source_end: 2s loop { repeat: 3 } warp { 1.2s: 1/2 2s: 1/1 }");
  assert.deepEqual(heardOf(song, c, 1.2, 12).map((b) => +b.toFixed(6)), [2, 6, 10]); assert.deepEqual(held(song, c, knotsOf(c)).length, 2);
});
test("sounds go to the grid from where the file has them", () => {
  const one = read(), { song, c } = one, at = Array.from({ length: 15 }, (_, i) => 0.5 * (i + 1) + 0.03 * Math.sin(5 * i)), hits = hitsIn(c, { at, strength: at.map((_, i) => 0.9 - i / 100) } as never, 50), zero = ratio(0);
  const all = evened(song, c, zero, [], hits, { grid: 0.5, power: 100 }); assert.deepEqual([all.count, all.left], [15, 0]); check(one, all.knots);
  at.forEach((x, i) => near(beatIn(song, c, all.knots, x), i + 1, 1e-3));
  assert.equal(said(c, evened(song, c, zero, all.knots, hits, { grid: 0.5, power: 100 }).knots), said(c, all.knots), "a second time changes nothing");
  const half = evened(song, c, zero, all.knots, hits, { grid: 0.5, power: 50 }).knots; near(beatIn(song, c, half, at[1]), 2 + 0.03 * Math.sin(5), 1e-3);
  const some = evened(song, c, zero, [], hits, { grid: 0.5, power: 100, from: ratio(4), to: ratio(8) }).knots; check(one, some);
  near(beatIn(song, c, some, at[1]), at[1] * 2); near(beatIn(song, c, some, at[5]), 6, 1e-3); near(beatIn(song, c, some, at[10]), at[10] * 2);
  assert.equal(hitsIn(c, { at, strength: at.map(() => 0.4) } as never, 50).length, 0);
});
