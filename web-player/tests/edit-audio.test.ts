// Places audio files in songs and changes how they play.
import assert from "node:assert/strict";
import test from "node:test";
import type { AudioInfo } from "../../engine/compiler/song.ts";
import { positionOf } from "../../engine/compiler/audio.ts";
import { ZERO, ratio } from "../../engine/compiler/ratio.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { catalog } from "../scripts/songs.ts";
import { beatAfter, beatsOf, secondsAt } from "../src/core/timing.ts";
import { addAudio, addClips, bodyOf, clipsIn, clipsOf, moveAudio, moveClips, placeText, removeAudio, removeClips, setAudio, tempoFrom, trimClip, usedOf, usesOf, valueIn } from "../src/edit/audio.ts";
import { applied } from "../src/edit/check.ts";
import { addTrack } from "../src/edit/structure.ts";
import { type Change, textOf } from "../src/edit/text.ts";
import { type Song, isAudioTrack, partIn, sectionOf } from "../src/edit/tree.ts";

const info: AudioInfo = { sha256: "0".repeat(64), sampleRate: 48000, channels: 1, frames: 480_000 };
const SONG = `title: "Test"
tempo: 120

track Keys { sound: SoraotoSynth.ep_keys }
track Vocal { }

section A 2 {
  Keys { @4 c4 d e f | g4:4 | }
}
section B = A { }
section C = A { Keys { bar 2 { c5:4 | } } }
`;
const compiled = (s: string) => { const { song, diagnostics } = compile(s, { catalog, audio: () => info }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), []); return song; };
const edit = (source: string, f: (source: string, file: Song) => Change[]) => { const next = applied(source, f(source, parse(source).file)); compiled(next); return next; };
const clip = (s: string, section: string, track: string, n = 0) => clipsIn(partIn(sectionOf(parse(s).file, section), track))[n];
const place = (section: string, track: string) => ({ section, track });
const heard = (s: string, track: string) => { const t = compiled(s).tracks.find((x) => x.name === track)!; return [t.events.map((e) => [e.start.value, e.pitch]), t.clips.map((c) => [c.start.value, c.path])]; };

test("a file goes into a part of its own, and the next beside it", () => {
  let s = edit(SONG, (a) => addAudio(a, place("A", "Vocal"), "1.1", "audio/声 1.wv"));
  assert(s.includes('  Vocal {\n    audio {\n      1.1 "audio/声 1.wv"\n    }\n  }\n}'), s);
  s = edit(s, (a) => addAudio(a, place("A", "Vocal"), "2.3", "audio/b.flac"));
  assert(s.includes('      1.1 "audio/声 1.wv"\n      2.3 "audio/b.flac"\n    }'), s);
  assert.deepEqual(usesOf(parse(s).file, "audio/b.flac").length, 1);
  s = edit(s, (a, f) => removeAudio(a, f, place("A", "Vocal"), clipsIn(partIn(sectionOf(f, "A"), "Vocal"))[0]));
  s = edit(s, (a, f) => removeAudio(a, f, place("A", "Vocal"), clipsIn(partIn(sectionOf(f, "A"), "Vocal"))[0]));
  assert.equal(s, SONG);
});

test("a section with the audio of another one gets all of it before it changes", () => {
  const one = edit(SONG, (a) => addAudio(a, place("A", "Vocal"), "1.1", "audio/x.wv")), two = edit(one, (a) => addAudio(a, place("B", "Vocal"), "2.1", "audio/y.wv"));
  assert.deepEqual(heard(two, "Vocal")[1], [[0, "audio/x.wv"], [8, "audio/x.wv"], [12, "audio/y.wv"], [16, "audio/x.wv"]]);
  const moved = edit(one, (a) => moveClips(a, place("B", "Vocal"), new Map([[0, "1.3"]])));
  assert.deepEqual(heard(moved, "Vocal")[1], [[0, "audio/x.wv"], [10, "audio/x.wv"], [16, "audio/x.wv"]]);
  const copied = one.replace("section B = A { }", "section B 2 { Vocal = A.Vocal }"), changed = edit(copied, (a) => trimClip(a, place("B", "Vocal"), 0, "2.1", [["length", "1/4"]]));
  assert.deepEqual(heard(changed, "Vocal")[1], [[0, "audio/x.wv"], [12, "audio/x.wv"], [16, "audio/x.wv"]]);
});

test("clips move, are copied and go, and keep what they say", () => {
  let s = edit(SONG, (a) => addClips(a, place("A", "Vocal"), [{ at: "1.1", text: '"audio/x.wv" { gain: -3db }' }, { at: "2.1", text: '"audio/y.wv"' }]));
  s = edit(s, (a) => moveClips(a, place("A", "Vocal"), new Map([[0, "1.2+1/16"], [1, "2.4"]])));
  assert(s.includes('1.2+1/16 "audio/x.wv" { gain: -3db }\n      2.4 "audio/y.wv"'), s);
  s = edit(s, (a) => addClips(a, place("A", "Vocal"), [{ at: "2.2", text: bodyOf(s, clip(s, "A", "Vocal")) }]));
  assert.deepEqual(clipsOf(parse(s).file, { section: "C", track: "Vocal" }).map((c) => c.at.text), ["1.2+1/16", "2.4", "2.2"]);
  s = edit(s, (a) => removeClips(a, place("A", "Vocal"), [0, 1]));
  assert.deepEqual(clipsOf(parse(s).file, { section: "A", track: "Vocal" }).map((c) => textOf(s, c)), ['2.2 "audio/x.wv" { gain: -3db }']);
  assert.equal(edit(s, (a) => removeClips(a, place("A", "Vocal"), [0])), SONG);
});

test("a place is written as a bar, a beat and the rest", () => {
  for (const [at, bar, beat, want] of [[ZERO, 4, 1, "1.1"], [ratio(13, 2), 4, 1, "2.3+1/8"], [ratio(1, 480), 4, 1, "1.1+1/1920"], [ratio(7, 2), 3, 0.5, "2.2"], [ratio(1, 3), 4, 1, "1.1+1/12"]] as const) {
    const [b, u] = [ratio(bar), ratio(beat * 2, 2)], text = placeText(at, b, u);
    assert.equal(text, want);
    assert.equal(positionOf(text, b, u, 4)!.compare(at), 0);
  }
});

test("only a track without a sound is for audio", () => {
  const { file } = parse("track A { sound: SoraotoSynth.ep_keys }\ntrack B { gain: 1db }\ntrack C = A { }\ntrack D = B { }\ntrack E = B { sound: SoraotoDrums }\nbus R { }");
  assert.deepEqual(["A", "B", "C", "D", "E", "R", "X"].filter((n) => isAudioTrack(file, n)), ["B", "D"]);
  assert.match(compile(SONG.replace("g4:4 | }", 'g4:4 | audio { 1.1 "audio/x.wv" } }'), { catalog, audio: () => info }).diagnostics[0].message, /^Keys has a sound:, so it cannot play audio/);
});

test("the length of a clip follows the tempo", () => {
  const s = SONG.replace("tempo: 120", "tempo: 60").replace("section A 2 {", 'section A 2 {\n  tempo { 60 | 120 | }\n  Vocal { audio { 1.1 "audio/x.wv" { source_end: 5s }  1.1 "audio/x.wv" { source_end: 5s  source_tempo: 60 }  1.1 "audio/x.wv" { length: 1/2 } } }');
  const { song } = compile(s, { catalog, audio: () => info }), clips = song.tracks.find((t) => t.name === "Vocal")!.clips.slice(0, 3);
  const [free, tied, short] = clips.map((c) => beatsOf(song, c));
  // The seconds go through the tempo of the song.
  assert(Math.abs(secondsAt(song, free) - 5) < 1e-6); assert.deepEqual([tied, short], [5, 2]); assert.equal(beatsOf(song, clips[2], true), beatAfter(song, 0, 10));
});

test("the bars of a file tell its tempo", () => {
  for (const [settings, seconds] of [["", 10], [" { source_start: 500ms  source_end: 8.5s }", 8], [" { source_end: 2 * 1s }", null]] as const) {
    const s = SONG.replace("track Vocal { }", "track Vocal { }\n").replace("g4:4 | }", `g4:4 | }\n  Vocal { audio { 1.1 "audio/x.wv"${settings} } }`);
    assert.equal(usedOf(s, clip(s, "A", "Vocal"), 10), seconds, settings);
  }
  assert.deepEqual([tempoFrom(16, 8), tempoFrom(16, 9.7)], ["120", "98.969"]);
});

test("settings of a clip come, change and go", () => {
  const start = edit(SONG, (a) => addAudio(a, place("A", "Vocal"), "1.1", "audio/x.wv")), line = (s: string) => /^ *1\.1.*|^ *2\.2.*/m.exec(s)![0].trim();
  const set = (s: string, path: string, text: string | null) => edit(s, (a, f) => setAudio(a, clipsIn(partIn(sectionOf(f, "A"), "Vocal"))[0], path, text));
  let s = start;
  const steps: [string, string | null, string][] = [
    ["gain", "-3db", "{ gain: -3db }"], ["fade_in.duration", "5ms", "{ gain: -3db  fade_in { duration: 5ms } }"], ["fade_in.curve", "ease_in", "{ gain: -3db  fade_in { duration: 5ms  curve: ease_in } }"],
    ["fade_in.duration", "10ms", "{ gain: -3db  fade_in { duration: 10ms  curve: ease_in } }"], ["fade_in.curve", null, "{ gain: -3db  fade_in { duration: 10ms } }"], ["fade_out.curve", null, "{ gain: -3db  fade_in { duration: 10ms } }"],
    ["loop.repeat", "3", "{ gain: -3db  fade_in { duration: 10ms }  loop { repeat: 3 } }"], ["reverse", "true", "{ gain: -3db  fade_in { duration: 10ms }  loop { repeat: 3 }  reverse: true }"],
    ["fade_in.duration", null, "{ gain: -3db  loop { repeat: 3 }  reverse: true }"], ["gain", null, "{ loop { repeat: 3 }  reverse: true }"], ["loop.repeat", null, "{ reverse: true }"], ["reverse", null, ""],
  ];
  for (const [path, text, want] of steps) {
    s = set(s, path, text);
    assert.equal(line(s), `1.1 "audio/x.wv"${want && ` ${want}`}`, path);
    if (text !== null) assert.equal(textOf(s, valueIn(clip(s, "A", "Vocal"), path)!), text);
  }
  assert.equal(s, start);
  assert.equal(set(start, "loop.crossfade", null), start);
  assert.equal(line(edit(set(start, "fade_out.duration", "1s"), (a, f) => moveAudio(clipsIn(partIn(sectionOf(f, "A"), "Vocal"))[0], "2.2"))), '2.2 "audio/x.wv" { fade_out { duration: 1s } }');
  assert.throws(() => moveAudio(clip(start, "A", "Vocal"), "x"));
});

test("a track for audio needs no sound", () => {
  const s = edit(SONG, (a, f) => addTrack(a, f, "Take"));
  assert(s.includes("track Take {\n}"), s);
  compiled(edit(s, (a) => addAudio(a, place("A", "Take"), "1.1", "audio/x.wv")));
});
