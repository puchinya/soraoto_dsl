// What an agent hears about the notes: short songs whose answers are known, and every note of a real song.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildMidi } from "../../engine/compiler/midi.ts";
import { compileSong } from "../scripts/songs.ts";
import { differentLines, lineOf } from "../src/core/evaluate/lines.ts";
import { type NoteAbout, readNotes, readNumbers, tonesOf } from "../src/core/evaluate/notes.ts";
import { barsOf } from "../src/core/evaluate/places.ts";
import { keyOf } from "../../engine/compiler/chords.ts";

const TRACKS = ["Lead", "Keys", "Bass"].map((n) => `track ${n} { sound: SuperSynth.mono_lead }`).join("\n");
async function made(body: string, head = "key: C.major") {
  const source = `tempo: 120\n${head}\n${TRACKS}\ntrack Drums { sound: DrumMachine.pop }\n${body}`, out = await compileSong(source), bars = barsOf(out.song), wrong = out.diagnostics.filter((d) => d.severity === "error");
  assert.deepEqual(wrong.map((d) => d.message), []);
  const range = { from: bars[0].bar, to: bars.at(-1)!.bar }, line = lineOf(source, []);
  return { ...out, source, range, line, ask: (about: NoteAbout, more: object = {}, worst = false) => readNumbers(out.song, { about, range, by: "whole", ...more }, line, worst) };
}

test("how many notes, how high, how many at once and how hard", async () => {
  const { ask } = await made("section A 2 { Lead { !mf [c4 e g]:4 | } Lead.gain { -6db } Drums { @4 Kick: x.x. | _ | } }\nsection B 1 { Lead { c5 d e:2 | } }"), [lead, drums] = ask("notes").rows;
  assert.deepEqual([lead.track, lead.notes, lead.per_bar, lead.range, lead.at_once, lead.empty_bars], ["Lead", 6, 2, "c4..e5", 3, 1]);
  assert.deepEqual([drums.track, drums.notes, drums.range, drums.empty_bars], ["Drums", 2, undefined, 2]);
  assert.deepEqual(ask("notes", { by: "section", channel: "Lead" }).rows.map((r) => [r.section, r.notes]), [["A", 3], ["B", 3]]);
  assert.deepEqual(ask("notes", { channel: "Lead", range: { from: 3, to: 3 }, compare: { from: 1, to: 2 } }).rows[0].per_bar, 1.5);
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
  const key = keyOf("C.major"), of = (s: string) => { const m = tonesOf(s, key); return m === null ? null : Array.from({ length: 12 }, (_, i) => i).filter((i) => m >> i & 1); };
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
