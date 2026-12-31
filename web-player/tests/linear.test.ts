// Audio that stands at places of the song: the bars that the editor shows, and the edits there.
import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../scripts/songs.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { ZERO, ratio } from "../../engine/compiler/ratio.ts";
import { addAudio, clipsOf, moveClips, removeClips } from "../src/edit/audio.ts";
import { beatsOf } from "../src/core/timing.ts";
import { applied } from "../src/edit/check.ts";
import { type Origins, carried, linearized, sameSound } from "../src/edit/linear.ts";
import { linesIn, sectionGround, snapped, songGround, widthOf } from "../src/edit/ground.ts";
import { addTrack } from "../src/edit/structure.ts";
import { addTake, foldClips, takesOf } from "../src/edit/takes.ts";
import { type Change, textOf } from "../src/edit/text.ts";
import { songPart } from "../src/edit/tree.ts";

const V = { section: null, track: "V" }, audio = (path: string) => ({ sha256: path.replace(/\W/g, "").padEnd(64, "0").slice(0, 64), sampleRate: 48000, channels: 1, frames: 480_000 });
const read = (source: string) => { const { song, diagnostics } = compile(source, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), [], source); return song; };
const edit = (source: string, changes: Change[]) => { const next = applied(source, changes); read(next); return next; };
const SONG = `tempo: 120\n\ntrack V {\n  audio {\n    1.1 "audio/a.wv"\n  }\n}\n\nsection A 2 { }\nsection B 2 {\n  meter: 3/4\n}\narrangement { A B A }\n`;

test("the bars of a song go on through its sections and meters", () => {
  const song = read(SONG), g = songGround(song);
  assert.deepEqual(g.bars.map((b) => [b.at.value, b.size.value, b.n, b.name]), [[0, 4, 1, "A"], [4, 4, 2, undefined], [8, 3, 3, "B"], [11, 3, 4, undefined], [14, 4, 5, "A"], [18, 4, 6, undefined]]);
  assert.equal(g.end.value, 22);
  for (const text of ["1.1", "2.4", "3.3+1/16", "4.1", "5.4", "6.1"]) assert.equal(g.text(g.place(text)!), text);
  assert.equal(g.place("3.4"), undefined, "a bar of three beats has no fourth one");
  assert.equal(g.text(ratio(26)), "8.1", "the last meter goes on");
  assert.equal(widthOf(songGround(song, 27)), 30);
  // The steps begin again in each bar.
  assert.equal(snapped(g, 10.4, "bar").value, 11); assert.equal(snapped(g, 13.8, ratio(2)).value, 14); assert.equal(snapped(g, 12.2, "beat").value, 12); assert.equal(snapped(g, 10.9, "bar", "before").value, 8);
  assert.deepEqual([...linesIn(g, 8, 14, "beat", 0)].map((l) => [l.at, l.kind]), [[8, "bar"], [9, "beat"], [10, "beat"], [11, "bar"], [12, "beat"], [13, "beat"]]);
  assert.deepEqual([...linesIn(g, 8, 14, "beat", 1e6)].map((l) => l.at), [8, 11]);
});
test("notes before the first bar are in the picture", () => {
  const song = read(`tempo: 120\ntrack K { sound: SoraotoSynth.ep_keys }\ntrack V { audio { 1.1 "audio/a.wv" } }\nsection A 2 {\n  K { pickup { @8 c4 e } @4 c4 d e f | c4 d e f | }\n}\n`), g = songGround(song);
  assert.equal(g.bars[0].n, 0); assert.equal(g.bars[1].at.value, 1); assert.equal(g.place("1.1")!.value, 1);
  assert.equal(g.text(ZERO), "1.1-1/4"); assert.equal(g.place("1.1-1/4")!.value, 0); assert.equal(snapped(g, 0.1, "bar").value, 1); assert.equal(snapped(g, 0.1, "beat").value, 0);
});
test("a section has the bars it always had", () => {
  const g = sectionGround(3, ratio(3), ratio(1), null);
  assert.equal(g.text(ratio(7)), "3.2"); assert.equal(g.place("3.2")!.value, 7); assert.equal(g.place("4.1"), undefined); assert.equal(snapped(g, 7.4, ratio(1, 2)).value, 7.5);
});
test("clips of a track are added, moved and taken out, and it stays linear", () => {
  let s = edit(SONG, addAudio(SONG, V, "3.2", "audio/b.wv"));
  assert.match(s, /1\.1 "audio\/a\.wv"\n {4}3\.2 "audio\/b\.wv"\n {2}\}/);
  assert.deepEqual(read(s).tracks[0].clips.map((c) => c.start.value), [0, 9]);
  s = edit(s, moveClips(s, V, new Map([[1, "5.1"]])));
  assert.deepEqual(clipsOf(parse(s).file, V).map((c) => textOf(s, c.at)), ["1.1", "5.1"]);
  s = edit(s, removeClips(s, V, [0, 1]));
  assert(songPart(parse(s).file, "V"), s); assert.equal(clipsOf(parse(s).file, V).length, 0);
  s = edit(s, addAudio(s, V, "2.1", "audio/c.wv"));
  assert.equal(read(s).tracks[0].clips[0].start.value, 4);
});
test("a new track can be linear from the start", () => {
  const s = edit(SONG, addTrack(SONG, parse(SONG).file, "W", undefined, true));
  assert(songPart(parse(s).file, "W")); assert.equal(songPart(parse(edit(SONG, addTrack(SONG, parse(SONG).file, "W"))).file, "W"), undefined);
  assert.equal(read(edit(s, addAudio(s, { section: null, track: "W" }, "4.1", "audio/b.wv"))).tracks[1].clips[0].start.value, 11);
});
test("clips of a track become takes", () => {
  let s = edit(SONG, foldClips(SONG, V, [[0]]));
  assert(takesOf(parse(s).file, V)); s = edit(s, addTake(s, V, "B", '1.1 "audio/b.wv"'));
  assert.deepEqual(read(s).tracks[0].comps[0].takes.map((t) => t.name), ["A", "B"]);
});

/** An edit of the order or the length, and what follows it. */
function follow(source: string, change: (s: string) => string, origins?: Origins, stay = false) {
  const now = change(source), version = (s: string) => ({ source: s, file: parse(s).file, song: compile(s, { catalog, audio }).song }), a = version(source), got = carried(a, version(now), origins, stay);
  return { ...got, text: edit(now, got.changes), was: a.song };
}
const placed = (s: string) => clipsOf(parse(s).file, V).map((c) => `${c.at.text} ${textOf(s, c).split('"')[1].slice(6, 7)}`), arrange = (to: string) => (s: string) => s.replace(/arrangement \{.*\}/, `arrangement { ${to} }`);
const spans = (s: string) => { const song = read(s); return song.tracks[0].clips.map((c) => [c.start.value, c.start.value + beatsOf(song, c)]); };
const THREE = SONG.replace('1.1 "audio/a.wv"', '1.1 "audio/a.wv" { length: 2bars }\n    3.1 "audio/b.wv" { length: 1bars }\n    5.2 "audio/c.wv" { length: 1bars }');
test("clips go with the performance that they were recorded for", () => {
  // The first A goes to the end. The bars of B have three beats.
  const r = follow(THREE, arrange("B A A"), [1, 2, 0]);
  assert.deepEqual(placed(r.text), ["5.1 a", "1.1 b", "3.2 c"]); assert.equal(r.gone, 0); assert.equal(r.moved, 3);
  assert.deepEqual(spans(r.text).sort((a, b) => a[0] - b[0]), [[0, 3], [7, 11], [14, 22]]);
  // A new one is silent, and one that is gone takes its audio along.
  assert.deepEqual(placed(follow(THREE, arrange("A A B A"), [0, undefined, 1, 2]).text), ["1.1 a", "5.1 b", "7.2 c"]);
  const less = follow(THREE, arrange("A A"), [0, 2]); assert.deepEqual(placed(less.text), ["1.1 a", "3.2 c"]); assert.equal(less.gone, 1);
});
test("a clip over a border is cut only where its parts go apart", () => {
  const long = SONG.replace('1.1 "audio/a.wv"', '2.1 "audio/a.wv" { length: 2bars fade_in { duration: 0.1s } fade_out { duration: 0.1s } }');
  assert.deepEqual(placed(follow(long, arrange("A B B A"), [0, 1, undefined, 2]).text), ["2.1 a"], "both parts keep their places");
  const r = follow(long, arrange("B A A"), [1, 0, 2]), clips = read(r.text).tracks[0].clips.toSorted((a, b) => a.start.compare(b.start));
  assert.deepEqual(spans(r.text).sort((a, b) => a[0] - b[0]), [[0, 4], [10, 14]]);
  assert.equal(clips[1].from, 0); assert.equal(clips[0].from, 2, "the second part goes on where the first one ended");
});
test("a shorter section loses the audio of its last bars, and what comes later follows", () => {
  const r = follow(THREE, (s) => s.replace("section A 2", "section A 1"));
  assert.deepEqual(spans(r.text), [[0, 4], [4, 7], [11, 14]]); assert.equal(r.gone, 2);
  assert.deepEqual(placed(follow(THREE, (s) => s.replace("section A 2", "section A 3")).text), ["1.1 a", "4.1 b", "6.2 c"]);
});
test("another meter keeps the beats after the start of the section", () => {
  assert.deepEqual(spans(follow(THREE, (s) => s.replace("meter: 3/4", "meter: 4/4")).text), [[0, 8], [8, 11], [17, 21]]);
});
test("a new name of a section moves nothing, and changed places without an arrangement do", () => {
  assert.equal(follow(THREE, (s) => s.replaceAll("A ", "C ")).changes.length, 0);
  const plain = `tempo: 120\ntrack V {\n  audio {\n    1.1 "audio/a.wv" { length: 1bars }\n    2.1 "audio/b.wv" { length: 1bars }\n  }\n}\n`;
  assert.deepEqual(placed(follow(`${plain}section A 1 { }\nsection B 1 { }\n`, () => `${plain}section B 1 { }\nsection A 1 { }\n`).text), ["2.1 a", "1.1 b"]);
});
test("audio can stay where it was, also in bars of another size", () => {
  const r = follow(THREE, arrange("B A A"), undefined, true);
  assert.deepEqual(spans(r.text), spans(THREE));
});
test("what lies after the end stays as far after the end", () => {
  const late = THREE.replace('5.2 "audio/c.wv" { length: 1bars }', '8.1 "audio/c.wv"');
  // It began 8 beats after the end, and the last bars have three beats now.
  assert.deepEqual(placed(follow(late, arrange("A B"), [0, 1]).text).slice(0, 2), ["1.1 a", "3.1 b"]);
});
test("takes and what is heard of them follow, too", () => {
  const takes = SONG.replace(/ {2}audio \{\n.*\n {2}\}/, '  takes {\n    take A { 1.1 "audio/a.wv" { length: 6bars } }\n    take B { 1.1 "audio/b.wv" { length: 6bars } }\n    comp { 1.1 A  3.1 B  5.1 A }\n  }');
  const r = follow(takes, arrange("B A A"), [1, 0, 2]), comp = read(r.text).tracks[0].comps[0];
  assert.deepEqual(comp.rows.map((x) => [x.at.value, x.take]), [[0, "B"], [6, "A"]]);
  const more = read(follow(takes, arrange("A B A A"), [0, 1, undefined, 2]).text).tracks[0].comps[0];
  assert.deepEqual(more.rows.map((x) => [x.at.value, x.take]), [[0, "A"], [8, "B"], [14, null], [22, "A"]]);
});

const convert = (source: string) => { const a = { source, file: parse(source).file, song: read(source) }, got = linearized(a, "V"); return { ...got, was: a.song, text: edit(source, got.changes) }; };
test("a track of the sections becomes a linear one that sounds the same", () => {
  const s = `tempo: 120\ntrack V { }\nsection A 2 {\n  V { audio {\n    1.2 "audio/a.wv" { length: 1bars }\n    2.4+1/16 "audio/b.wv" { gain: -3db }\n  } }\n}\nsection B 2 {\n  meter: 3/4\n  V { audio { 2.1 "audio/c.wv" { length: 1bars } } }\n}\nsection C 1 { V { audio { 1.1 "audio/d.wv" } } }\narrangement { A B A }\n`, r = convert(s);
  assert(sameSound(r.was, read(r.text), "V"), r.text); assert.deepEqual(placed(r.text), ["1.2 a", "2.4+1/16 b", "4.1 c", "5.2 a", "6.4+1/16 b"]);
  assert.deepEqual([r.takes, r.clips, r.flat], [0, 1, false]); assert.doesNotMatch(r.text.slice(r.text.indexOf("section A")), /V \{/);
});
const TAKES = 'V { takes {\n    take A { 1.1 "audio/a.wv" }\n    take B { 1.1 "audio/b.wv" }\n    take C { 1.2 "audio/c.wv" }\n    comp { 1.1 A  2.1 B }\n    crossfade: 20ms\n  } }';
test("takes stay takes when only one played section has audio", () => {
  const r = convert(`tempo: 120\ntrack V { }\nsection A 2 { }\nsection B 2 {\n  ${TAKES}\n}\narrangement { A B }\n`), comp = read(r.text).tracks[0].comps[0];
  assert(sameSound(r.was, read(r.text), "V"), r.text); assert.deepEqual(comp.rows.map((x) => [x.at.value, x.take]), [[8, "A"], [12, "B"]]); assert.deepEqual([r.takes, r.clips, r.flat], [0, 0, false]);
});
test("takes that play twice become clips, and the unused ones are counted", () => {
  const r = convert(`tempo: 120\ntrack V { }\nsection B 2 {\n  ${TAKES}\n}\narrangement { B B }\n`), t = read(r.text).tracks[0];
  assert.deepEqual([r.takes, r.clips, r.flat], [1, 0, true]); assert.equal(t.comps.length, 0); assert.equal(t.clips.length, 4);
  assert.deepEqual(t.clips.map((c) => c.path), ["audio/a.wv", "audio/b.wv", "audio/a.wv", "audio/b.wv"]);
});
