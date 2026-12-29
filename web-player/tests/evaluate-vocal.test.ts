// What an agent is told of a voice, against voices that are made here and whose mistakes are known. Plays nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileSong } from "../scripts/songs.ts";
import { Meter, RATE } from "../src/core/evaluate/meter.ts";
import { barsOf } from "../src/core/evaluate/places.ts";
import type { Heard } from "../src/core/evaluate/sound.ts";
import { type NoteSung, findings, noteRows, overall, sungCompared, vocal } from "../src/core/evaluate/vocal.ts";
import { MARGIN, follow } from "../src/core/evaluate/voice.ts";
import { secondsAt } from "../src/core/timing.ts";

let seed = 1;
const noise = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 30 - 1; };
/** Formants of the vowels, in Hz. */
const VOWELS: Record<string, number[]> = { a: [800, 1300, 2800], i: [300, 2300, 3100], u: [330, 1300, 2400], e: [500, 1900, 2700], o: [480, 850, 2700] };
/** How a note is sung, apart from what is written. `cents` and `gain` get the seconds in the note. */
interface Way { vowel?: string; cents?: (t: number) => number; gain?: (t: number) => number; late?: number; whisper?: boolean; hiss?: number; click?: number }
const LINE = `@4 c4 e g a | f4:2 g:2 | c5:4 | a4 g e c |`, WORDS = "さ い た ま ね の ゆ か し み と";
const songOf = (line = LINE, words = WORDS, more = "", sound = "SuperSynth.vocal_ah", bars = line.split("|").length - 1, language = "ja-JP") => compileSong(`tempo: 120\ntrack Vocal { sound: ${sound}  performance: vocal { language: "${language}" } ${more} }\nsection A ${bars} { Vocal { ${line} }${words && `  Vocal.lyrics { "${words}" }`} }`);
/** A voice for the notes of a song, with a short noise before each vowel, as in さ. */
async function sings(ways: Record<number, Way> = {}, { line, words, language, pitch = 0, dirt = 0 }: { line?: string; words?: string; language?: string; pitch?: number; dirt?: number } = {}): Promise<{ heard: Heard; notes: NoteSung[]; made: Awaited<ReturnType<typeof songOf>> }> {
  const made = await songOf(line, words, undefined, undefined, undefined, language), { song } = made;
  assert.deepEqual(made.diagnostics.filter((d) => d.severity === "error"), []);
  const bars = barsOf(song), at = [...bars.map((b) => b.from), bars.at(-1)!.to].map((b) => Math.round(secondsAt(song, b) * RATE)), x = new Float32Array(at.at(-1)! + RATE), events = song.tracks[0].events, begin = (k: number) => (events[k] ? secondsAt(song, events[k].start.value - song.start.value) + (ways[k]?.late ?? 0) / 1000 : Infinity);
  for (const [k, e] of events.entries()) {
    const way = ways[k] ?? {}, from = begin(k), written = secondsAt(song, e.start.value - song.start.value), to = Math.min(secondsAt(song, e.start.value + e.duration.value - song.start.value), begin(k + 1) - 0.06), formants = VOWELS[way.vowel ?? "aiueo"[k % 5]];
    for (let i = Math.max(0, Math.round((from - 0.06) * RATE)); i < Math.round((from - 0.005) * RATE); i++) x[i] += 0.03 * noise();
    let turn = 0;
    for (let i = Math.round(from * RATE), n = 0; i < Math.round(to * RATE); i++, n++) {
      const t = i / RATE - written, hz = 440 * 2 ** ((e.pitch! + pitch - 69 + (way.cents?.(t) ?? 0) / 100) / 12), edge = Math.min(1, n / RATE / 0.01, (to - i / RATE) / 0.01) * (way.gain?.(t) ?? 1);
      turn += 2 * Math.PI * hz / RATE;
      let v = 0;
      if (way.whisper) v = 0.08 * noise(); else for (let h = 1; h * hz < 8000 && h < 40; h++) v += Math.sin(h * turn) / h * formants.reduce((s, f) => s + 1 / (1 + ((h * hz - f) / 150) ** 2), 0) * 0.25;
      x[i] += edge * (v + (way.hiss ?? 0) * noise());
    }
  }
  if (dirt) for (let i = 0; i < x.length; i++) x[i] += dirt * noise();
  const meter = new Meter(at, x.length, false), range = { from: 1, to: bars.length };
  meter.write(x, x);
  const post = meter.end(), heard: Heard = { song, range, at, tail: true, channels: [{ name: "Vocal", kind: "track", tables: { post } }, { name: "master", kind: "master", tables: { post } }] };
  const wide = new Float32Array(x.length + 2 * MARGIN); wide.set(x, MARGIN);
  return { heard, made, notes: vocal(heard, "Vocal", range, follow(wide, x.length), 0) };
}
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
