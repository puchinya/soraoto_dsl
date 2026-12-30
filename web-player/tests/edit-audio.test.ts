// Places audio files in songs and changes how they play.
import assert from "node:assert/strict";
import test from "node:test";
import type { AudioInfo } from "../../engine/compiler/song.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { catalog } from "../scripts/songs.ts";
import { addAudio, clipsIn, moveAudio, removeAudio, setAudio, tempoFrom, usedOf, usesOf, valueIn } from "../src/edit/audio.ts";
import { applied } from "../src/edit/check.ts";
import { addTrack, writeOut } from "../src/edit/structure.ts";
import { type Change, textOf } from "../src/edit/text.ts";
import { type Song, partIn, sectionOf } from "../src/edit/tree.ts";

const info: AudioInfo = { sha256: "0".repeat(64), sampleRate: 48000, channels: 1, frames: 480_000 };
const SONG = `title: "Test"
tempo: 120

track Keys { sound: SuperSynth.ep_keys }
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
const place = (section: string, track: string) => ({ section, track, bars: 2 });
const heard = (s: string, track: string) => { const t = compiled(s).tracks.find((x) => x.name === track)!; return [t.events.map((e) => [e.start.value, e.pitch]), t.clips.map((c) => [c.start.value, c.path])]; };

test("a file goes into a part of its own, and the next beside it", () => {
  let s = edit(SONG, (a, f) => addAudio(a, f, place("A", "Vocal"), "1.1", "audio/声 1.wv"));
  assert(s.includes('  Vocal {\n    audio {\n      1.1 "audio/声 1.wv"\n    }\n  }\n}'), s);
  s = edit(s, (a, f) => addAudio(a, f, place("A", "Vocal"), "2.3", "audio/b.flac"));
  assert(s.includes('      1.1 "audio/声 1.wv"\n      2.3 "audio/b.flac"\n    }'), s);
  assert.deepEqual(usesOf(parse(s).file, "audio/b.flac").length, 1);
  s = edit(s, (a, f) => removeAudio(a, f, "A", "Vocal", clipsIn(partIn(sectionOf(f, "A"), "Vocal"))[0]));
  s = edit(s, (a, f) => removeAudio(a, f, "A", "Vocal", clipsIn(partIn(sectionOf(f, "A"), "Vocal"))[0]));
  assert.equal(s, SONG);
});

test("notes stay beside a file, also those of another section", () => {
  for (const section of ["A", "B", "C"]) {
    const s = edit(SONG, (a, f) => addAudio(a, f, place(section, "Keys"), "2.1", "audio/x.wv")), [notes] = heard(SONG, "Keys"), [now, clips] = heard(s, "Keys");
    assert.deepEqual(now, notes, section);
    assert.deepEqual(clips, section === "A" ? [[4, "audio/x.wv"], [12, "audio/x.wv"], [20, "audio/x.wv"]] : [[section === "B" ? 12 : 20, "audio/x.wv"]], section);
  }
  // A section that has only the audio of another one gets all of it.
  const one = edit(SONG, (a, f) => addAudio(a, f, place("A", "Vocal"), "1.1", "audio/x.wv")), two = edit(one, (a, f) => addAudio(a, f, place("B", "Vocal"), "2.1", "audio/y.wv"));
  assert.deepEqual(heard(two, "Vocal")[1], [[0, "audio/x.wv"], [8, "audio/x.wv"], [12, "audio/y.wv"], [16, "audio/x.wv"]]);
});

test("notes that are written out keep the audio beside them", () => {
  const s = edit(SONG, (a, f) => addAudio(a, f, place("A", "Keys"), "2.1", "audio/x.wv"));
  for (const section of ["A", "B", "C"]) assert.deepEqual(heard(edit(s, (a, f) => writeOut(a, f, place(section, "Keys"))), "Keys"), heard(s, "Keys"), section);
});

test("the bars of a file tell its tempo", () => {
  for (const [settings, seconds] of [["", 10], [" { source_start: 500ms  source_end: 8.5s }", 8], [" { source_end: 2 * 1s }", null]] as const) {
    const s = SONG.replace("track Vocal { }", "track Vocal { }\n").replace("g4:4 | }", `g4:4 | }\n  Vocal { audio { 1.1 "audio/x.wv"${settings} } }`);
    assert.equal(usedOf(s, clip(s, "A", "Vocal"), 10), seconds, settings);
  }
  assert.deepEqual([tempoFrom(16, 8), tempoFrom(16, 9.7)], ["120", "98.969"]);
});

test("settings of a clip come, change and go", () => {
  const start = edit(SONG, (a, f) => addAudio(a, f, place("A", "Vocal"), "1.1", "audio/x.wv")), line = (s: string) => /^ *1\.1.*|^ *2\.2.*/m.exec(s)![0].trim();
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
  compiled(edit(s, (a, f) => addAudio(a, f, place("A", "Take"), "1.1", "audio/x.wv")));
});
