// What an agent is told of a voice, against voices that are made here and whose mistakes are known. Plays nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type NoteSung, findings, noteRows, overall, sungCompared } from "../src/core/evaluate/vocal.ts";
import { type Way, sings } from "./voices.ts";

const line = () => 7, near = (v: number | undefined, want: number, off: number, what = "") => assert(v !== undefined && Math.abs(v - want) <= off, `${what} ${v}, not ${want}`);

test("what is sung as written gives small numbers and nothing that stands out", async () => {
  for (const pitch of [0, -24, 12]) {
    const { notes } = await sings({}, { pitch }), o = overall(notes) as any;
    for (const [k, n] of notes.entries()) { near(n.sung.cents, 100 * pitch, 5, `pitch of ${k}`); if (n.sung.vowel_ms !== undefined) near(n.sung.vowel_ms, 0, 20, `vowel of ${k}`); }
    assert.equal(o.notes, 11); assert.equal(o.pitch_measured, 11); assert(o.vowel_measured >= 9, JSON.stringify(notes.map((n) => n.sung)));
    if (!pitch) { assert.deepEqual(findings(notes, line), []); assert.equal(o.vibrato, undefined); }
  }
});

test("each mistake is found at its note, and only there", async () => {
  for (const [what, way, found, check] of [
    ["too low", { cents: () => -60 }, "below the written pitch", (n) => near(n.sung.cents, -60, 5)],
    ["too high", { cents: () => 45 }, "above the written pitch", (n) => near(n.sung.cents, 45, 5)],
    ["an octave", { cents: () => 1200 }, "above the written pitch", (n) => near(n.sung.cents, 1200, 5)],
    ["late", { late: 110 }, "vowel begins late", (n) => near(n.sung.vowel_ms, 110, 20)],
    ["early", { late: -110 }, "vowel begins early", (n) => near(n.sung.vowel_ms, -110, 20)],
    ["a wail", { cents: (t) => 700 * Math.sin(2 * Math.PI * 1.3 * t) }, "the pitch is not steady", (n) => assert.equal(n.sung.cents, undefined)],
    ["a hole", { gain: (t) => (t > 0.4 && t < 0.52 ? 0 : 1) }, "silence inside the note", (n) => { near(n.sung.gap?.ms, 120, 25); near(n.sung.gap?.after_ms, 400, 25); }],
    ["short", { gain: (t) => (t < 0.45 ? 1 : 0) }, "stops before the note ends", (n) => near(n.sung.early_ms, 550, 30)],
    ["a leap", { cents: (t) => (t > 0.55 ? 0 : 200) }, "pitch leaps inside the note", (n) => near(Math.abs(n.sung.leap!.cents), 200, 10)],
    ["a swell", { gain: (t) => (t > 0.5 ? 1 : 0.15) }, "level leaps inside the note", (n) => near(n.sung.swell?.db, 16, 3)],
    ["soft", { gain: () => 0.15 }, "quieter than the notes around", () => {}], ["loud", { gain: () => 6 }, "louder than the notes around", () => {}],
    ["harsh", { hiss: 0.1 }, "more high range than the other notes", () => {}],
  ] as [string, Way, string, (n: NoteSung) => void][]) {
    const { notes } = await sings({ 5: way }), rows = findings(notes, line);
    // What comes too early cuts off the note before it.
    assert(rows.length > 0 && rows.filter((r) => what !== "early" || r.beat === 3).every((r) => r.bar === 2 && r.beat === 3 && r.words === "の" && r.line === 7), `${what} ${JSON.stringify(rows)}`); assert(rows.some((r) => r.found === found), `${what} ${JSON.stringify(rows)}`); check(notes[5]);
  }
});

test("vibrato has its rate and its depth, and is no mistake", async () => {
  for (const [hz, depth] of [[4.5, 30], [5.5, 60], [6.5, 100]]) {
    const { notes } = await sings({ 6: { cents: (t) => depth * Math.sin(2 * Math.PI * hz * t) } }), { vibrato, cents } = notes[6].sung;
    near(vibrato?.hz, hz, 0.3); near(vibrato?.cents, depth, 10); assert(vibrato!.steady_percent > 85); near(cents, 0, 8);
    assert.deepEqual(findings(notes, line), []); assert(notes.every((n, k) => k === 6 || !n.sung.vibrato));
  }
});

test("a scoop, a slide to the next note and a written curve are no mistakes", async () => {
  const scoop = await sings({ 4: { cents: (t) => -200 * Math.exp(-t / 0.06) }, 5: { cents: (t) => (t > 0.9 ? 300 * (t - 0.9) / 0.1 : 0) } });
  assert.deepEqual(findings(scoop.notes, line), []);
  // Only a voice that is an octave off all the time is an octave off.
  for (const [cents, want] of [[(t: number) => (t > 0.4 && t < 0.6 ? 1200 : 0), 0], [() => -1200, -1200]] as const) near((await sings({ 4: { cents } })).notes[4].sung.cents, want, 5);
  // The voice follows the curve once, and once it does not.
  const bent = "@4 c4 e g a | f4:2{ pitch_curve: curve { 0st -> 2st } } g:2 | c5:4 | a4 g e c |";
  assert.deepEqual(findings((await sings({ 4: { cents: (t) => 200 * t } }, { line: bent })).notes, line), []);
  const flat = findings((await sings({}, { line: bent })).notes, line); assert.equal(flat[0].found, "below the written pitch"); assert.equal(flat[0].has_pitch_curve, true);
});

test("what cannot be told is said, not guessed", async () => {
  const { notes } = await sings({ 1: { whisper: true }, 5: { gain: () => 0 } });
  assert.equal(notes[1].sung.cents, undefined); assert.equal(notes[1].sung.no_pitch, "no clear tone"); assert(notes[1].sung.voiced_percent < 10);
  assert.equal(notes[5].sung.no_pitch, "silent"); assert.deepEqual(findings(notes, line).map((r) => [r.found, r.bar, r.beat]), [["not heard", 2, 3]]);
  const o = overall(notes) as any; assert.deepEqual([o.notes, o.pitch_measured, o.no_pitch], [11, 9, { "no clear tone": 1, silent: 1 }]);
  const chord = await sings({}, { line: "[c4 e]:2 g:2 |", words: "" }); assert.deepEqual(chord.notes.map((n) => n.sung.no_pitch), ["notes overlap", "notes overlap", undefined]);
  const short = await sings({}, { line: "@32 c4 d e f g a b c5 _:24 |", words: "" }); assert(short.notes.every((n) => n.sung.cents === undefined && n.sung.no_pitch === "too short"), JSON.stringify(short.notes.map((n) => n.sung)));
  assert((noteRows(notes, line)[1] as unknown[]).includes("no clear tone"));
});

test("two syllables on a note, a rest and noise behind the voice are no mistakes", async () => {
  const two = await sings({ 0: { gain: (t) => (t > 0.42 && t < 0.52 ? 0 : 1) } }, { line: "c4:2 e:2 | _:2 g4:2 |", words: "あ{かた} い さ" });
  assert.deepEqual(findings(two.notes, line), [], "two syllables");
  const english = await sings({ 1: { cents: () => -60 } }, { line: "c4:2 e:2 | g4:2 c:2 |", words: "Hel lo / big world", language: "en-US" });
  assert.deepEqual(findings(english.notes, line).map((r) => [r.words, r.found]), [["lo", "below the written pitch"]]);
  const { notes } = await sings({}, { dirt: 0.004 }); for (const n of notes) near(n.sung.cents, 0, 6); assert.deepEqual(findings(notes, line), []);
});

test("two renders: which notes came nearer to what is written", async () => {
  const before = (await sings({ 2: { cents: () => -60 }, 5: { late: 90 }, 6: { cents: () => 5 } })).notes, after = (await sings({ 6: { cents: () => 50 } })).notes, out = sungCompared(before, after, line) as any;
  assert.deepEqual([out.notes, out.nearer, out.farther, out.rows.length], [11, 2, 1, 3]);
  const at = (bar: number, beat: number) => out.rows.find((r: any) => r.bar === bar && r.beat === beat);
  assert.equal(at(1, 3).to_written, "nearer"); near(at(1, 3).cents[0], -60, 5); near(at(1, 3).cents[1], 0, 5); near(at(2, 3).vowel_ms[0], 90, 20); assert.equal(at(3, 1).to_written, "farther");
  assert.deepEqual((sungCompared(after, after, line) as any).rows, []);
});
