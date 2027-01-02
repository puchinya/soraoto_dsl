// The kind and the layout of a clip that plays chords: read from its macros, and changed without the rest.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "../../engine/compiler/parser.ts";
import { KIND_KEYS, type Maker, makerOf, ownMakers, placesOf, setKind, setPlace, textFor } from "../src/edit/accompany.ts";
import { type Change, patch } from "../src/edit/text.ts";
import { partIn, sectionOf } from "../src/edit/tree.ts";

const HEAD = `macro Wide($input: Chords, $by: Int = 2) -> Notes { return $input |> ChordVoicing() }
macro Needs($input: Chords, $by: Int) -> Notes { return $input |> ChordVoicing() }
macro Less($input: Chords) -> Chords { return $input |> filter |$c| { $c.index == 0 } }
macro High($input: Notes) -> Notes { return $input |> Transpose(12st) }
`;
const clip = (stages: string) => { const source = `${HEAD}section A 1 { chords { C | } K = chords${stages && ` |> ${stages}`} }`, { file } = parse(source), part = partIn(sectionOf(file, "A"), "K")!, own = ownMakers(file); return { source, part, own, now: makerOf(source, part.stages, own) }; };
const after = (stages: string, change: (c: ReturnType<typeof clip>) => Change[]) => { const c = clip(stages); return /K = (.*) \}$/.exec(patch(c.source, change(c)))![1]; };
const kind = (stages: string, to: string, bar = 4) => after(stages, (c) => setKind(c.source, c.part, c.now, to, bar)), place = (stages: string, to: string) => after(stages, (c) => setPlace(c.source, c.now as Maker, to));
const read = (stages: string) => { const { now } = clip(stages); return now && [now.kind, now.place].filter(Boolean).join(" "); };

test("the macros of a song that can stand on a card", () => assert.deepEqual(clip("").own, ["Wide"]));
test("every kind and layout is read as it is written", () => {
  for (const k of KIND_KEYS) for (const p of placesOf(k).length ? placesOf(k) : [undefined]) assert.equal(read(`${textFor(k, p, 4)} |> Swing()`), [k, p].filter(Boolean).join(" "));
});
test("other texts of the same", () => {
  for (const [text, want] of [["ChordVoicing(c3..c5, open)", "held open"], ["ChordVoicing(tones: full, style: close, voices: 3)", "held close"], ["ChordVoicing(style: drop3)", "held other"], ["ChordVoicing(style: open, tones: shell)", "held other"], ["GuitarVoicing(style: open, frets: 7)", "other open"], ["GuitarVoicing() |> Rhythm(\"a~~~~~~~\")", "other open"], ["BassLine(octave: 1)", "bass"], ["BassLine(\"1.5.8.5.\")", "eighths"], ["Arpeggio() |> Rhythm(\"a~~~~~~~\")", "other"], ["Wide(3)", "Wide"], ["Less() |> WalkingBass()", "walking"], ["High()", undefined], ["", undefined]] as const) assert.equal(read(text), want, text);
});
test("another kind keeps what comes after, and a voicing that both have", () => {
  assert.equal(kind("ChordVoicing(range: c4..c5, style: open) |> Swing() |> Humanize(seed: 1)", "pulse"), 'chords |> ChordVoicing(range: c4..c5, style: open) |> Rhythm("a~a~a~a~") |> Swing() |> Humanize(seed: 1)');
  assert.equal(kind('ChordVoicing(style: open) |> Rhythm("a~~~a~~~") |> Swing()', "held"), "chords |> ChordVoicing(style: open) |> Swing()");
  assert.equal(kind("GuitarVoicing() |> GuitarStrum() |> Swing()", "walking"), "chords |> WalkingBass() |> Swing()");
  assert.equal(kind("Less() |> BassLine() |> Swing()", "strum"), "chords |> Less() |> GuitarVoicing() |> GuitarStrum() |> Swing()");
  assert.equal(kind("BassLine()", "Wide"), "chords |> Wide()"); assert.equal(kind("Wide(3)", "bass"), "chords |> BassLine()"); assert.equal(kind("", "held"), "chords |> ChordVoicing()");
  assert.equal(kind("BassLine()", "eighths", 3), 'chords |> BassLine("111111")'); assert.equal(kind("ChordVoicing()", "pulse", 1.25), 'chords |> ChordVoicing() |> Rhythm("a~a~a", cell: 1/16)');
});
test("another layout changes its own arguments only", () => {
  assert.equal(place("ChordVoicing(c4..c5, open, voices: 3) |> Swing()", "shell"), "chords |> ChordVoicing(range: c4..c5, voices: 3, tones: shell) |> Swing()");
  assert.equal(place("ChordVoicing(tones: shell)", "close"), "chords |> ChordVoicing()"); assert.equal(place("ChordVoicing(style: drop3)", "drop2"), "chords |> ChordVoicing(style: drop2)");
  assert.equal(place("GuitarVoicing(frets: 7) |> GuitarStrum()", "compact"), "chords |> GuitarVoicing(frets: 7, style: compact) |> GuitarStrum()");
});
