// What an agent hears about the notes: short songs whose answers are known, and every note of a real song.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildMidi } from "../../engine/compiler/midi.ts";
import { compileSong } from "../scripts/songs.ts";
import { differentLines, lineOf } from "../src/core/evaluate/lines.ts";
import { type NoteAbout, readNotes, readNumbers } from "../src/core/evaluate/notes.ts";
import { barsOf } from "../src/core/evaluate/places.ts";
import { tonesOf } from "../src/core/evaluate/score.ts";
import { keyOf } from "../../engine/compiler/chords.ts";

const TRACKS = ["Lead", "Keys", "Bass"].map((n) => `track ${n} { sound: SoraotoSynth.mono_lead }`).join("\n");
async function made(body: string, head = "key: C.major") {
  const source = `tempo: 120\n${head}\n${TRACKS}\ntrack Drums { sound: SoraotoDrums.pop }\n${body}`, out = await compileSong(source), bars = barsOf(out.song), wrong = out.diagnostics.filter((d) => d.severity === "error");
  assert.deepEqual(wrong.map((d) => d.message), []);
  const range = { from: bars[0].bar, to: bars.at(-1)!.bar }, line = lineOf(source, []);
  return { ...out, source, range, line, ask: (about: NoteAbout, more: object = {}, worst = false) => readNumbers(out.song, { about, range, by: "whole", ...more }, line, worst) };
}

test("how many notes, how high, how many at once and how hard", async () => {
  const { ask } = await made("section A 2 { Lead { !mf [c4 e g]:4 | } Lead.gain { -6db } Drums { @4 Kick: x.x. | _ | } }\nsection B 1 { Lead { c5 d e:2 | } }"), [lead, drums] = ask("notes").rows;
  assert.deepEqual([lead.track, lead.notes, lead.per_bar, lead.range, lead.at_once, lead.empty_bars], ["Lead", 6, 2, "c4..e5", 3, 1]);
  assert.deepEqual([drums.track, drums.notes, drums.range, drums.empty_bars], ["Drums", 2, undefined, 2]);
  assert.deepEqual(ask("notes", { by: "section", channel: "Lead" }).rows.map((r) => [r.section, r.notes]), [["A", 3], ["B", 3]]);
  assert.deepEqual(ask("notes", { channel: "Lead", range: { from: 3, to: 3 }, compare: { from: 1, to: 2 } }).rows[0].delta, { notes: 0, per_bar: 1.5, at_once: -2, empty_bars: -1 });
});

test("harmony: outside of the key, outside of the chord, and a semitone apart", async () => {
  const { ask, source } = await made("section A 2 {\n  chords { C | G7 | }\n  Lead { e4:2 f#4:2 | f4:2 a4:2 | }\n  Keys { c4:4 | [b3 f4]:4 | }\n  Bass { @8 c2 d e f g f e d | g2:8 | }\n}"), { rows, missing } = ask("harmony", {}, true);
  const lineNo = source.split("\n").findIndex((l) => l.includes("Lead {") && l.includes("f#4")) + 1;
  assert.equal(missing, undefined);
  assert.deepEqual(rows.filter((r) => r.found === "not in the key").map((r) => [r.track, r.note, r.bar, r.beat, r.beats, r.strong_beat, r.line, r.chord]), [["Lead", "f#4", 1, 3, 2, true, lineNo, "C"]]);
  // F in the bass passes by. A over G7 stays for two beats.
  assert.deepEqual(rows.filter((r) => r.found === "not in the chord").map((r) => [r.track, r.note]), [["Lead", "a4"]]);
  assert.deepEqual(rows.filter((r) => r.found === "a semitone apart"), []);
  const clash = await made("section A 1 { chords { C | } Lead { c5:4 | } Keys { _:2 b4:2 | } Bass { @16 _:8 c#4 _:7 | } }"), found = clash.ask("harmony", {}, true).rows.filter((r) => r.found === "a semitone apart");
  assert.deepEqual(found.map((r) => [r.notes, r.beat, r.beats]), [["Lead c5 + Keys b4", 3, 2], ["Lead c5 + Bass c#4", 3, 0.25]]);
  // B belongs to Cmaj7, so it is no clash there.
  assert.deepEqual((await made("section A 1 { chords { Cmaj7 | } Lead { c5:4 | } Keys { b4:4 | } }")).ask("harmony").rows, []);
  const bare = await made("section A 1 { Lead { f#4:4 | } }", ""); assert.deepEqual(bare.ask("harmony").rows, []); assert.equal(bare.ask("harmony").missing!.length, 2);
});

test("the tones of a chord, also of one that was moved", () => {
  const key = keyOf("C.major"), of = (s: string) => { const m = tonesOf(s, key)?.mask ?? null; return m === null ? null : Array.from({ length: 12 }, (_, i) => i).filter((i) => m >> i & 1); };
  assert.deepEqual([of("C"), of("G/B"), of("Am7"), of("F/G")], [[0, 4, 7], [2, 7, 11], [0, 4, 7, 9], [0, 5, 7, 9]]);
  assert.deepEqual([of("D (C +2)"), of("N.C."), of("?")], [[2, 6, 9], null, null]);
});

test("melody: range, leaps, the same note, and where a singer can breathe", async () => {
  const { ask } = await made("section A 3 {\n  Lead { c4 c c d | e4 c6:2 _ | [c4 e5]:2 d5:2 | }\n  Drums { @4 Kick: x... | _ | _ | }\n}"), { rows } = ask("melody"), [m] = rows;
  assert.equal(rows.length, 1);
  assert.deepEqual([m.range, m.semitones, m.same_note_in_a_row, m.leaps_over_a_fifth, m.highest_line_of_chords], ["c4..c6", 24, 3, 2, true]);
  assert.deepEqual(m.largest_leap, { semitones: 20, bar: 2, beat: 2, line: 8 }); assert.equal(m.longest_without_rest_beats, 7); assert.equal(m.rest_percent, 8);
});

test("rhythm: where the notes begin, and the bass with the kick", async () => {
  const { ask } = await made("section A 1 { Bass { @8 c2 c c _ c _ _ c | } Drums { @16 Kick: x...x...x....... | Hat: x.x.x.x.x.x.x.xx | } }"), of = (track: string) => ask("rhythm").rows.find((r) => r.track === track)!;
  assert.deepEqual([of("Bass").on_the_beat_percent, of("Bass").offbeat_eighths_percent, of("Bass").with_the_kick_percent], [60, 40, 60]);
  assert.deepEqual([of("Drums").sixteenths_percent, of("Drums").with_the_kick_percent, of("Drums").starts_per_bar], [11, undefined, 9]);
  const triplets = await made("section A 1 { Lead { @4 (c4 d e):2/3 _:2 | } }").catch(() => null);
  if (triplets) assert.equal(triplets.ask("rhythm").rows[0].off_the_grid_percent, undefined);
});

test("structure: which sections are alike", async () => {
  const { ask } = await made("section A 1 { Lead { c4 d e f | } }\nsection B 1 { Lead { g4 a b c5 | } Bass { c2:4 | } }\narrangement { A B A }"), rows = ask("structure").rows;
  assert.deepEqual(rows.map((r) => [r.section, r.tracks, r.most_like, r.same_notes_percent, r.same_rhythm_percent, r.same_tracks_percent]), [["A 1", 1, undefined, undefined, undefined, undefined], ["B", 2, "A 1", 0, 80, 50], ["A 2", 1, "A 1", 100, 100, 100]]);
});

/** Starts, keys and strengths of the notes of a MIDI file, by the name of the track. */
function struck(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset), division = v.getUint16(12), out = new Map<string, string[]>();
  for (let at = 14; at < bytes.length;) {
    const end = at + 8 + v.getUint32(at + 4), notes: string[] = [];
    let name = "", tick = 0, status = 0;
    at += 8;
    const long = () => { let n = 0, b; do { b = bytes[at++]; n = n * 128 + (b & 127); } while (b & 128); return n; };
    while (at < end) {
      tick += long();
      if (bytes[at] & 128) status = bytes[at++];
      if (status === 0xff) { const kind = bytes[at++], n = long(); if (kind === 3) name = new TextDecoder().decode(bytes.subarray(at, at + n)); at += n; }
      else if (status >= 0xf0) at += long();
      else { const a = bytes[at++], b = status >> 4 === 12 || status >> 4 === 13 ? 0 : bytes[at++]; if (status >> 4 === 9 && b) notes.push(`${(tick / division).toFixed(2)} ${a}`); }
    }
    if (notes.length) out.set(name, notes.sort());
  }
  return out;
}
const PITCH = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"], pitchOf = (n: string) => { const [, name, octave] = /^([a-g]#?)(-?\d+)$/.exec(n)!; return PITCH.indexOf(name) + 12 * (Number(octave) + 1); };

test("read_notes gives the notes that the MIDI file has", async () => {
  const source = readFileSync(new URL("../public/songs/jpop-blue-hour-signal.soraoto", import.meta.url), "utf8"), { song } = await compileSong(source), bars = barsOf(song), midi = struck(buildMidi(song)), rows = readNotes(song, { from: bars[0].bar, to: bars.at(-1)!.bar }, lineOf(source, []));
  let checked = 0;
  for (const track of song.tracks) {
    if (!track.events.length || track.events.some((e) => e.drum)) continue;
    const mine = rows.filter((r) => r.track === track.name && r.notes).flatMap((r) => String(r.notes).split(", ").map((n) => { const [, beat, name] = /^([\d.]+) ([^:]+):/.exec(n)!; return `${(bars.find((b) => b.bar === r.bar)!.from + Number(beat) - 1).toFixed(2)} ${pitchOf(name)}`; })).sort(), theirs = midi.get(track.name);
    assert(theirs, track.name); assert.equal(mine.length, theirs.length, track.name);
    // A file has ticks, so a start may lie a little beside.
    const off = mine.filter((n) => { const [at, pitch] = n.split(" "); return !theirs.some((m) => { const [b, q] = m.split(" "); return q === pitch && Math.abs(Number(b) - Number(at)) < 0.02; }); });
    assert.deepEqual(off, [], track.name); checked += mine.length;
  }
  assert(checked > 3000, String(checked));
});

test("read_notes: chords, drums, velocity and the lines of the song", async () => {
  const { song, line, range } = await made("section A 1 {\n  chords { C:2 G:2 | }\n  Lead { @8 !f c4:2 d _:5 | }\n  Drums { @4 Kick: x... | }\n}"), rows = readNotes(song, range, line);
  assert.deepEqual([rows[0].bar, rows[0].section, rows[0].key], [1, "A", "C.major"]); assert.match(String(rows[0].chords), /C.*G/);
  assert.match(String(rows[1].notes), /^1 c4:1 v[\d.]+, 2 d4:0\.5 v/); assert.deepEqual(rows[1].lines, [9]); assert.match(String(rows[2].notes), /^1 Kick v/);
  assert.deepEqual(readNotes(song, range, line, ["Drums"]).map((r) => r.track), [undefined, "Drums"]);
});

test("the lines that differ", () => {
  assert.deepEqual(differentLines("a\nb\nc", "a\nx\nc"), [{ line: 2, was: "b", now: "x" }]);
  assert.deepEqual(differentLines("a\nb\nc", "a\nc"), [{ line: 2, was: "b" }]);
  assert.deepEqual(differentLines("a\nc\nd\ne", "a\nb\nc\nd\nf"), [{ line: 2, now: "b" }, { line: 5, was: "e", now: "f" }]);
  assert.deepEqual(differentLines("a", "a"), []);
});

test("phrases: where they begin, how sure that is, and which ones are alike", async () => {
  const { ask, source } = await made(`section A 8 {
  chords { C | F | C | G | C | F | Dm | C | }
  Lead { @4 c4 d e g | f4:2 _:2 | d4 e f a | g4:2 _:2 | c4 d e g | a4:2 _:2 | @4 c4 c c c | c4:2 _:2 | }
}`), { rows, top } = ask("phrases"), at = source.split("\n").findIndex((l) => l.includes("Lead { @4")) + 1;
  assert.match(String(top!.how), /Guessed/);
  assert.deepEqual(rows.map((r) => [r.phrase, r.from, r.beats, r.notes, r.begins_after, r.sure]), [[1, "1:1", 6, 5, "start", "high"], [2, "3:1", 6, 5, "rest of 2", "high"], [3, "5:1", 6, 5, "rest of 2", "high"], [4, "7:1", 6, 5, "rest of 2", "high"]]);
  assert.deepEqual([rows[0].highest, rows[0].range, rows[0].ends_on, rows[0].line, rows[0].like], ["g4 at 1:4", "c4..g4", "f4, root of F", at, undefined]);
  assert.deepEqual([rows[1].like, rows[2].like, rows[3].like], [{ phrase: 1, how: "moved by +1 steps of the key", percent: 100 }, { phrase: 1, how: "same", percent: 80 }, { phrase: 1, how: "same rhythm, other notes", percent: 100 }]);
  // Chords are read by their highest notes, and only when somebody names the track.
  const thick = await made("section A 2 { Keys { [c4 e g]:4 | [d4 f a]:4 | } }"); assert.deepEqual(thick.ask("phrases").rows, []); assert.match(thick.ask("phrases").missing![0], /name one as channel/); assert.equal(thick.ask("phrases", { channel: "Keys" }).rows[0].range, "g4..a4");
  // Without a rest nobody can tell.
  const endless = await made("section A 9 { Lead { (c4:1 d e f |)*9 } }"); assert.deepEqual(endless.ask("phrases").rows.map((r) => [r.beats, r.sure]), [[36, "low"]]);
});

test("motifs: what comes again, moved, in another track, or only in its rhythm", async () => {
  const { ask } = await made(`section A 6 {
  Lead { @8 c4:2 e:1 g:5 | _:8 | d4:2 f:1 a:5 | _:8 | g4:2 g:1 c4:5 | _:8 | }
  Keys { @8 _:8 | e5:2 g:1 b:5 | _:8 | _:8 | _:8 | _:8 | }
}`), { rows, top } = ask("motifs");
  assert.match(String(top!.how), /3 to 8 notes/); assert.deepEqual(rows.map((r) => [r.track, r.notes, r.times, r.at]), [["Lead", "c4:1 e4:0.5 g4:2.5", 3, "1:1, 3:1 +2, Keys 2:1 +16"]]);
  const longer = await made("section A 3 { Lead { @8 c4:2 e:1 g:1 e:4 | d4:2 f:1 a:1 f:4 | g4:2 g:1 c4:1 a4:4 | } }"); assert.deepEqual(longer.ask("motifs").rows.map((r) => [r.notes, r.times, r.same_rhythm_elsewhere]), [["c4:1 e4:0.5 g4:0.5 e4:2", 2, 1]]);
  // One note again and again is no shape.
  assert.deepEqual((await made("section A 2 { Lead { c4:1 c c c | c4:1 c c c | } }")).ask("motifs").rows, []);
});

test("tension: how a note outside of the chord comes and where it goes", async () => {
  const { ask } = await made(`section A 6 {
  chords { C | F | G | C | F | C | }
  Lead { f4:2 e4:2 | g4:2 c5:2 | c5:4 | d4:1 e4:1 c4:1 a4:1 | a4:4 | b4:4 | }
}`), { rows, top } = ask("tension"), said = rows.map((r) => [r.bar, r.beat, r.note, r.chord, r.is_its, r.kind, r.resolves_to ?? r.resolves]);
  assert.deepEqual(said, [
    [1, 1, "f4", "C", "11", "leans, then a step", "e4"], [2, 1, "g4", "F", "9", "left by a leap", false], [3, 1, "c5", "G", "11", "same note as before", false],
    [4, 1, "d4", "C", "9", "leans, then a step", "e4"], [4, 4, "a4", "C", "13", "is repeated", "a4"], [6, 1, "b4", "C", "major seventh", "ends the line", false],
  ]);
  assert.deepEqual([rows[0].after_beats, rows[0].beats, rows[0].strong_beat, top!.strong_or_long_notes, top!.resolved, top!.not_resolved], [2, 2, true, 11, 3, 3]);
  const over = await made("section A 2 { chords { C | F | } Lead { e4:3 f4:1 | ~:2 g4:2 | } }"), under = await made("section A 2 { chords { C | F | } Lead { c4:2 e4:2 | ~:4 | } }");
  assert.deepEqual(over.ask("tension").rows.map((r) => [r.note, r.kind, r.resolves_to, r.after_beats]), [["f4", "comes before its chord", "f4", 1], ["g4", "ends the line", undefined, undefined]]);
  assert.deepEqual(under.ask("tension").rows.map((r) => [r.note, r.chord, r.is_its, r.kind]), [["e4", "F", "major seventh", "held into the next chord"]]);
  const bare = await made("section A 1 { Lead { f4:4 | } }"); assert.match(bare.ask("tension").missing![0], /no chords/);
});

test("arrangement: pairs of tracks, and what changes from one section to the next", async () => {
  const { ask } = await made(`section A 2 {
  Lead { c5:4 | c5:4 | }  Keys { _:4 | [a4 c5]:4 | }  Bass { @4 c2 c c c | c2 c c c | }
  Drums { @4 Kick: x.x. | x.x. | }
}
section B 1 { Lead { !ff @8 c6 d e f g f e d | } Bass { c2:4 | } }`), { rows } = ask("arrangement"), of = (tracks: string) => rows.find((r) => r.tracks === tracks)!;
  assert.deepEqual(of("Lead + Keys"), { tracks: "Lead + Keys", together_percent: 100, same_register_percent: 100, closest_in_bars: "2", ranges: "c5..g6 / a4..c5", begin_together_percent: 100 });
  assert.equal(rows[0].tracks, "Lead + Keys"); assert.equal(of("Lead + Bass").same_register_percent, 0); assert.deepEqual(of("Bass + Drums"), { tracks: "Bass + Drums", begin_together_percent: 100 });
  assert(ask("arrangement", { channel: "Keys" }).rows.every((r) => String(r.tracks).includes("Keys")));
  const [a, b] = ask("structure").rows as any[]; assert.deepEqual([a.at_once, a.range, a.from_the_last], [5, "c2..c5", undefined]); assert.deepEqual([b.from_the_last.notes_per_bar, b.from_the_last.enters, b.from_the_last.leaves], [9 - 16 / 2, undefined, "Keys, Drums"]); assert(b.from_the_last.velocity > 0 && b.from_the_last.mean_pitch > 0);
});

test("melody: where it is high and where it holds", async () => {
  const { ask } = await made("section A 4 { Lead { c4:1 d e f | c5:4 | c4:1 d e f | b4:1 c5 b4 c5 | } }"), [lead] = ask("melody", { channel: "Lead" }).rows;
  assert.deepEqual([lead.notes_per_bar, lead.highest, lead.longest, lead.lengths_in_beats, lead.high_notes_fill_bars, lead.long_notes_fill_bars], [3.3, { note: "c5", bar: 2, beat: 1 }, { beats: 4, bar: 2, beat: 1 }, "1: 92 %, 4: 8 %", "2, 4", "2"]);
});
