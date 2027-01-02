// Edits everything of a song but its notes: names, order, mixing, definitions. The notes are in edit.test.ts.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import type * as A from "../../engine/compiler/ast.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import { catalog } from "../scripts/songs.ts";
import { Chords } from "../src/edit/chords.ts";
import { applied } from "../src/edit/check.ts";
import * as D from "../src/edit/definitions.ts";
import { Drums } from "../src/edit/drums.ts";
import * as M from "../src/edit/mix.ts";
import { Notes } from "../src/edit/notes.ts";
import * as P from "../src/edit/settings.ts";
import * as S from "../src/edit/structure.ts";
import { type Change, Refused, patch } from "../src/edit/text.ts";
import { type Song, channelOf, channelsOf, nameOf, sectionOf, sectionsOf } from "../src/edit/tree.ts";

const SONG = `// A song for the tests.
title: "Test"
tempo: 120  // slow
meter: 4/4

let soft = !p
let riff = { @8 c4 e g e c e g e | }

track Lead {
  sound: SoraotoSynth.ep_keys { filter_cutoff: 2khz }
  gain: -3db  pan: 0.1
  effects {
    EQ { band1_gain: 1db }
    Reverb.plate { mix: 0.2 }
  }
  send { Room: -6db }
}
group Band {
  track Bass { sound: SoraotoSynth.picked_bass  duck { Drums: -4db } }
  track Drums { sound: SoraotoDrums.pop }
}
bus Room { effects { Reverb { mix: 1.0 } } }

section A 4 {
  chords { C | F G | % | C }
  Lead { ( $riff | )*2 @4 c4 [e g] _ d | ~:4 | }
  Bass { loop { @4 c2:2 g | } }
  Drums {
    Kick: ( x... .... x... .... | )*4
    Hat: x.x. x.x. x.x. x.x. | %*3 |
  }
  Lead.gain { -6db -> 0db | }
}
section B = A { Lead { bar 2 { c5:4 | } } }
arrangement { A B*2 A(key: +2) }
`;
const make = (s: string) => compile(s, { catalog }), errors = (s: string) => make(s).diagnostics.filter((d) => d.severity === "error").map((d) => `${s.slice(d.from, d.to)}: ${d.message}`);
const edit = (f: (source: string, file: Song) => Change[], source = SONG) => { const next = applied(source, f(source, parse(source).file)); assert.equal(errors(next).join("; "), ""); return next; };
const refused = (reason: string, f: (source: string, file: Song) => unknown, source = SONG) => assert.throws(() => f(source, parse(source).file), (e) => e instanceof Refused && e.reason === reason);
const changed = (next: string, source = SONG) => { const a = source.split("\n"), b = next.split("\n"); return b.filter((l) => !a.includes(l)); };
const at = (n: number, d = 1) => ratio(n, d);

test("the song of the tests has no mistakes", () => { assert.deepEqual(errors(SONG), []); });

test("notes in fragments, loops and derived sections", () => {
  const notes = (section: string, track: string, source = SONG) => new Notes(source, parse(source).file, { section, track, bars: 4 });
  assert.deepEqual(notes("A", "Lead").list().map((n) => [`${n.at}`, n.pitches, `${n.length}`, n.shared, n.fragment ?? ""]).filter((_, i) => i % 7 === 0), [["0", [60], "1/2", 2, "riff"], ["7/2", [64], "1/2", 2, "riff"], ["7", [67], "1/2", 2, "riff"]]);
  assert.equal(notes("B", "Lead").list().find((n) => n.bar === 1)!.pitches[0], 72);
  // The fragment changes, and with it both bars that play it.
  assert.deepEqual(changed(edit((s) => notes("A", "Lead", s).move([{ at: at(1, 2) }], at(0), 1).changes())), ["let riff = { @8 c4 f g e c e g e | }"]);
  assert.deepEqual(changed(edit((s) => notes("A", "Bass", s).remove([{ at: at(2) }]).changes())), ["  Bass { loop { @4 c2:2 _ | } }"]);
  // Only this bar gets another note.
  const own = edit((s, f) => S.ownBar(s, f, { section: "B", track: "Lead", bars: 4 }, 0));
  assert.match(own, /bar 1 \{ @8 c4 e g e c e g e \| \}/);
  assert.match(edit((s) => notes("B", "Lead", s).add(at(0), at(1), 72).changes(), own), /bar 1 \{ @8 \[c4 c5\] e g/);
  assert.match(edit((s, f) => S.writeOut(s, f, { section: "A", track: "Bass", bars: 4 })), /@4\n {4}c2:2 g \|\n {4}c2:2 g \|/);
});

test("drums and chords", () => {
  assert.match(edit((s, f) => new Drums(s, f, { section: "A", track: "Drums", bars: 4 }).set("Hat", 0, 1, "g")), /Hat: xgx\. x\.x\./);
  assert.match(edit((s, f) => new Drums(s, f, { section: "A", track: "Drums", bars: 4 }).addLane("Snare")), /%\*3 \|\n {4}Snare: _ \| _ \| _ \| _ \|\n/);
  assert.equal(changed(edit((s, f) => new Drums(s, f, { section: "A", track: "Drums", bars: 4 }).removeLane("Hat"))).length, 0);
  assert.match(edit((s, f) => new Chords(s, f, "A", 4).set(0, "Em7 A7")), /chords \{ Em7 A7 \| F G \|/);
  assert.deepEqual(new Chords(SONG, parse(SONG).file, "A", 4).bars.map((b) => [b?.items, b?.shared]), [[["C"], 1], [["F", "G"], 2], [["F", "G"], 2], [["C"], 1]]);
  refused("mistake", (s, f) => new Chords(s, f, "A", 4).set(0, "C | D"));
  assert.throws(() => edit((s, f) => new Chords(s, f, "A", 4).set(0, "Hm7")));
  assert.match(edit((s, f) => new Chords(s, f, "A", 2).set(1, "Am"), SONG.replace("  chords { C | F G | % | C }\n", "").replace("section A 4", "section A 4")), /chords \{\n {4}N\.C\. \| Am \|\n {2}\}/);
});

test("the tempo and the meter change where the ones that play are written", () => {
  const song = "tempo: 120\nsection A 1 { tempo: 90 }\nsection B = A { }\nsection C 1 { meter: 3/4 }\nsection D 1 { tempo { 90 -> 60 | } }\n", file = parse(song).file, put = (section: string | undefined, name: "tempo" | "meter", text: string) => patch(song, P.putHeld(song, file, section, name, text));
  assert.equal(put("A", "tempo", "91"), song.replace("tempo: 90", "tempo: 91"));
  assert.equal(put("B", "tempo", "91"), song.replace("tempo: 90", "tempo: 91"));
  for (const s of ["C", undefined]) assert.equal(put(s, "tempo", "91"), song.replace("120", "91"));
  assert.equal(put("C", "meter", "5/4"), song.replace("3/4", "5/4"));
  assert.equal(put("A", "meter", "5/4"), song.replace("tempo: 120\n", "tempo: 120\nmeter: 5/4\n"));
  assert.deepEqual([P.heldBy(file, "D", "tempo")!.value.kind, P.heldBy(file, "B", "tempo")!.section, P.heldBy(file, "A", "meter")], ["curve", "A", undefined]);
});

test("settings of the song, of tracks and of devices", () => {
  assert.deepEqual(changed(edit((s, f) => P.putSong(s, f, "tempo", "98"))), ["tempo: 98  // slow"]);
  assert.deepEqual(changed(edit((s, f) => P.putSong(s, f, "key", "D.minor"))), ["key: D.minor"]);
  assert.equal(edit((s, f) => P.putSong(s, f, "meter", null)), SONG.replace("meter: 4/4\n", ""));
  assert.deepEqual(changed(edit((s, f) => P.putItem(s, channelOf(f, "Lead"), "gain", "2db"))), ["  gain: 2db  pan: 0.1"]);
  assert.deepEqual(changed(edit((s, f) => P.putItem(s, channelOf(f, "Lead"), "pan", null))), ["  gain: -3db"]);
  assert.match(edit((s, f) => P.putItem(s, channelOf(f, "Room"), "gain", "-1db")), /bus Room \{ effects \{ Reverb \{ mix: 1\.0 \} \}\n {2}gain: -1db\n\}/);
  const sound = (f: Song) => M.soundOf(channelOf(f, "Lead")) as A.Component, eq = (f: Song) => M.effectsOf(channelOf(f, "Lead"))[0] as A.Component;
  assert.deepEqual(changed(edit((s, f) => P.putParameter(s, sound(f), "filter_cutoff", P.numberText(1500, "hz", "2khz")))), ["  sound: SoraotoSynth.ep_keys { filter_cutoff: 1.5khz }"]);
  assert.deepEqual(changed(edit((s, f) => P.putParameter(s, sound(f), "filter_cutoff", null))), ["  sound: SoraotoSynth.ep_keys"]);
  assert.deepEqual(changed(edit((s, f) => P.putParameter(s, eq(f), "band8_gain", "2db"))), ["    EQ { band1_gain: 1db  band8_gain: 2db }"]);
  assert.match(edit((s, f) => P.putBlock(s, channelOf(f, "Lead"), "humanize", "timing", "5ms")), /humanize \{ timing: 5ms \}/);
  for (const [v, unit, now, text] of [[0.02, "seconds", undefined, "20ms"], [0.35, "seconds", "200ms", "350ms"], [-6.04, "db", "0db", "-6.04db"], [440, "hz", undefined, "440hz"], [0.333, undefined, "0.1", "0.33"]] as const) assert.equal(P.numberText(v, unit, now), text);
});

test("effects, sends, ducking, groups and shared sounds", () => {
  const lead = (f: Song) => channelOf(f, "Lead"), channel = (s: string, name: string) => make(s).song.channels.find((c) => c.name === name)!;
  const effects = (s: string) => channel(s, "Lead").effects.map((e) => e.name);
  assert.deepEqual(effects(edit((s, f) => M.addEntry(s, lead(f), "effects", "Limiter"))), ["EQ", "Reverb", "Limiter"]);
  assert.deepEqual(effects(edit((s, f) => M.moveEffect(s, lead(f), 0, 1))), ["Reverb", "EQ"]);
  assert.deepEqual(effects(edit((s, f) => M.removeEntry(s, lead(f), "effects", 0))), ["Reverb"]);
  assert.deepEqual(channel(edit((s, f) => M.setSend(s, lead(f), "Room", "-12db", true)), "Lead").sends.map((x) => x.gain), [-12]);
  assert.equal(edit((s, f) => M.setSend(s, lead(f), "Room", null)), SONG.replace("  send { Room: -6db }\n", ""));
  assert.match(edit((s, f) => M.setSend(s, channelOf(f, "Drums"), "Room", "-9db")), /track Drums \{ sound: SoraotoDrums\.pop\n {4}send \{ Room: -9db \}\n {2}\}/);
  assert.match(edit((s, f) => M.setDuck(s, lead(f), "Drums", "-3db")), /duck \{ Drums: -3db \}/);
  assert.match(edit((s, f) => M.setSound(s, lead(f), "SoraotoDrums.pop"), SONG.replace(/ {2}Lead \{[^\n]*\n/, "").replace(" { Lead { bar 2 { c5:4 | } } }", " { }").replace(" { filter_cutoff: 2khz }", "")), /sound: SoraotoDrums\.pop\n {2}gain/);
  assert.equal(channel(edit((s, f) => M.setGroup(s, f, "Lead", "Band")), "Lead").to, "Band");
  assert.equal(channel(edit((s, f) => M.setGroup(s, f, "Bass", null)), "Bass").to, "master");
  assert.equal(channel(edit((s, f) => M.setGroup(s, f, "Lead", "Keys")), "Lead").to, "Keys");
  assert.equal(channelsOf(parse(edit((s, f) => M.setGroup(s, f, "Drums", null), edit((s, f) => M.setGroup(s, f, "Bass", null)))).file).filter((c) => c.kind === "group").length, 0);
  const shared = edit((s, f) => M.shareSound(s, f, "Lead", "Piano"));
  assert.match(shared, /instrument Piano \{[^]*\n\}\n\ntrack Lead \{\n {2}sound: Piano\n\}/);
  assert.match(shared, /Piano\.gain \{/);
  assert.equal(make(edit((s, f) => M.useShared(s, f, "Bass", "Piano"), shared)).song.tracks.find((t) => t.name === "Bass")!.channel, "Piano");
});

test("another sound takes along only the curves that it can use", () => {
  const song = `let sweep = curve { 1khz -> 2khz | }
let low = curve { -6db -> 0db | }
track Lead {
  sound: SoraotoSynth.ep_keys
  effects { Delay { mix: 0.1 } }
  modulate { sound.filter_cutoff: 500hz { lfo: sine  rate: 1/4 }  effects.Delay.mix: 0.2 { lfo: sine  rate: 1/2 } }
}
track Low = Lead { }
track Bass { sound: SoraotoSynth.sub_bass  modulate { sound.filter_cutoff: 50hz { lfo: sine  rate: 1/4 } } }
section A 1 {
  Lead { c4:4 | }  Low { c3:4 | }  Bass { c2:4 | }
  Lead.sound.filter_cutoff: $sweep
  Low.sound.filter_cutoff { 1khz -> 3khz | }
  Bass.sound.filter_cutoff { 1khz -> 4khz | }
  Lead.gain: $low
}
arrangement { A }
`;
  assert.deepEqual(errors(song), []);
  const wrongIn = (s: string) => make(s).diagnostics.filter((d) => d.severity === "error"), swap = (to: string, source = song) => { const text = patch(source, M.setSound(source, channelOf(parse(source).file, "Lead"), to)); return { text, ...M.removeUnfit(text, parse(text).file, "Lead", wrongIn(text)) }; };
  const drums = swap("SoraotoDrums.pop"), next = patch(drums.text, drums.changes);
  assert.deepEqual([errors(next), drums.gone.length], [[], 3]);
  assert.match(next, /modulate \{ {1,2}effects\.Delay\.mix: 0\.2 \{ lfo: sine {2}rate: 1\/2 \} \}/);
  assert.ok(!/(Lead|Low)\.sound/.test(next) && /Bass\.sound\.filter_cutoff \{ 1khz -> 4khz/.test(next) && /sound\.filter_cutoff: 50hz/.test(next) && /Lead\.gain: \$low/.test(next));
  // A sound with the same parameters keeps all of them, and a block goes with its last entry.
  assert.deepEqual([swap("SoraotoSynth.warm_pad").gone.length, wrongIn(swap("SoraotoSynth.warm_pad").text).length], [0, 0]);
  const alone = swap("SoraotoDrums.pop", song.replace("  effects.Delay.mix: 0.2 { lfo: sine  rate: 1/2 }", ""));
  assert.deepEqual([errors(patch(alone.text, alone.changes)), /effects \{ Delay \{ mix: 0\.1 \} \}\n\}/.test(patch(alone.text, alone.changes))], [[], true]);
  // A track that plays a shared sound has no curve of its own for it.
  const both = song.replace("track Low = Lead { }", "track Low { sound: SoraotoSynth.sub_bass }\ninstrument Keys { sound: SoraotoSynth.ep_keys }"), text = patch(both, M.useShared(both, parse(both).file, "Lead", "Keys")), shared = M.removeUnfit(text, parse(text).file, "Lead", wrongIn(text), true);
  assert.deepEqual([errors(patch(text, shared.changes)), shared.gone.map((g) => g.target)], [[], ["Lead.sound.filter_cutoff", "Lead.gain"]]);
});

test("outputs of an instrument", () => {
  const drums = (f: Song) => channelOf(f, "Drums"), ways = (s: string) => make(s).song.channels.find((c) => c.name === "Drums")!.outputs.map((o) => [o.output, o.to]);
  const one = edit((s, f) => M.setOutput(s, drums(f), "kick", "Room")), two = edit((s, f) => M.setOutput(s, drums(f), "hat", "Room"), one);
  assert.match(two, /outputs \{ kick: Room  hat: Room \}/);
  assert.deepEqual([ways(one), ways(two)], [[["kick", "Room"]], [["kick", "Room"], ["hat", "Room"]]]);
  // A new bus comes in the same step.
  const fresh = edit((s, f) => [...M.setOutput(s, drums(f), "kick", "Kick"), ...S.addBus(s, f, "Kick")], two);
  assert.deepEqual([ways(fresh), errors(fresh)], [[["kick", "Kick"], ["hat", "Room"]], []]);
  // The name of an output is not that of a channel.
  assert.match(edit((s, f) => S.rename(f, "channel", "Kick", "hat"), fresh), /outputs \{ kick: hat  hat: Room \}/);
  assert.match(edit((s, f) => S.removeChannel(s, f, "Room"), fresh), /outputs \{ kick: Kick \}/);
  const back = edit((s, f) => M.setOutput(s, drums(f), "kick", null), one);
  assert.deepEqual([ways(back), /outputs/.test(back)], [[], false]);
  assert.equal(edit((s, f) => M.setOutput(s, drums(f), "kick", null)), SONG);
  // Another sound has other outputs.
  const text = patch(one, M.setSound(one, drums(parse(one).file), "SoraotoSynth.ep_keys")), { changes, gone } = M.removeUnfit(text, parse(text).file, "Drums", make(text).diagnostics.filter((d) => d.severity === "error"));
  assert.deepEqual([gone, /outputs/.test(patch(text, changes))], [[{ kind: "output", target: "Drums.kick" }], false]);
});

test("tracks, sections and their order", () => {
  assert.match(edit((s, f) => S.addTrack(s, f, "Pad", "SoraotoSynth.warm_pad")), /\n\}\n\ntrack Pad \{\n {2}sound: SoraotoSynth\.warm_pad\n\}\nbus Room/);
  const two = "track A {\n}\n\ngroup G {\n  track B {\n  }\n  track C {\n  }\n}\n", put = (after: string) => patch(two, S.addTrack(two, parse(two).file, "N", "SoraotoSynth.ep_keys", false, after));
  assert.equal(put("A"), two.replace("track A {\n}", "track A {\n}\n\ntrack N {\n  sound: SoraotoSynth.ep_keys\n}"));
  assert.equal(put("B"), two.replace("track B {\n  }", "track B {\n  }\n\n  track N {\n    sound: SoraotoSynth.ep_keys\n  }"));
  assert.match(edit((s, f) => S.addBus(s, f, "Echo", "StereoDelay")), /bus Echo/);
  assert.match(edit((s, f) => S.addSection(s, f, "C", 8, "A")), /arrangement \{ A B\*2 A\(key: \+2\) C \}/);
  assert.match(edit((s, f) => S.copySection(s, f, "B", "B2")), /section B2 = A \{ Lead[^]*\{ A B\*2 B2 A/);
  const without = edit((s, f) => S.removeSection(s, f, "B"));
  assert.deepEqual(S.steps(without, parse(without).file), [{ name: "A", from: 0 }, { name: "A", args: "key: +2", from: 1 }]);
  refused("taken", (s, f) => S.removeSection(s, f, "A"));
  assert.match(edit((s, f) => S.setSteps(s, f, [{ name: "B" }, { name: "A", args: "key: +2" }, { name: "A" }, { name: "A" }])), /arrangement \{ B A\(key: \+2\) A\*2 \}/);
  assert.match(edit((s, f) => S.rename(f, "section", "A", "Verse")), /section B = Verse [^]*\{ Verse B\*2 Verse\(key/);
  const renamed = edit((s, f) => S.rename(f, "channel", "Drums", "Beat"));
  assert.ok(!/\bDrums/.test(renamed) && /duck \{ Beat: -4db \}/.test(renamed));
  assert.equal(edit((s, f) => S.rename(f, "channel", "Beat", "Drums"), renamed), SONG);
  assert.ok(/ {2}Hall\.gain/.test(edit((s, f) => S.rename(f, "channel", "Lead", "Hall"))) && /send \{ Hall: -6db \}/.test(edit((s, f) => S.rename(f, "channel", "Room", "Hall"))));
  refused("taken", (s, f) => S.rename(f, "channel", "Lead", "Bass"));
  refused("name", (s, f) => S.rename(f, "channel", "Lead", "c4"));
  assert.throws(() => edit((s, f) => S.rename(f, "channel", "Lead", "track")));
  const gone = edit((s, f) => S.removeChannel(s, f, "Drums"));
  assert.ok(!/Drums|duck/.test(gone));
  assert.ok(!/Lead/.test(edit((s, f) => S.removeChannel(s, f, "Lead"))));
  assert.ok(!/Bass|Drums|Band/.test(edit((s, f) => S.removeChannel(s, f, "Band"))));
  assert.ok(!/send/.test(edit((s, f) => S.removeChannel(s, f, "Room"))));
  const copy = make(edit((s, f) => S.copyTrack(s, f, "Lead", "Lead2"))).song;
  const played = (name: string) => copy.tracks.find((t) => t.name === name)!.events.map((e) => `${e.start} ${e.duration} ${"pitch" in e && e.pitch}`);
  assert.deepEqual(played("Lead2"), played("Lead"));
  assert.deepEqual(sectionsOf(parse(edit((s, f) => S.moveBy(s, f, "section", "B", -1))).file).map((s) => s.name.text), ["B", "A"]);
  assert.match(edit((s, f) => S.setBars(s, sectionOf(f, "A"), 8)), /section A 8 \{/);
  assert.match(edit((s, f) => S.setBars(s, sectionOf(f, "A"), null)), /section A \{/);
  assert.match(edit((s, f) => S.setBase(s, sectionOf(f, "B"), null).concat(S.setClip(s, f, "B", "Lead", S.emptyClip(4, false)))), /section B \{ Lead/);
});

test("clips and curves", () => {
  const text = S.clipText(SONG, parse(SONG).file, "A", "Drums")!;
  assert.match(edit((s, f) => S.setClip(s, f, "B", "Drums", text)), /\n {2}Drums \{\n {4}Kick:/);
  assert.equal(edit((s, f) => S.setClip(s, f, "A", "Bass", null)), SONG.replace(/ {2}Bass \{ loop.*\n/, ""));
  assert.match(edit((s, f) => S.setClip(s, f, "B", null, " { Am | % | F | G | }")), /chords \{ Am \| % \|/);
  const section = (f: Song) => sectionOf(f, "A"), gain = (f: Song) => S.curvesOf(section(f))[0];
  assert.match(edit((s, f) => S.addCurve(s, section(f), "Bass.pan", "-0.5", "0.5")), /Bass\.pan \{ -0\.5 -> 0\.5 \}/);
  assert.match(edit((_, f) => S.setCurve(gain(f), ["-6db -> 0db ease_in", "0db -> -3db"])), /Lead\.gain \{ -6db -> 0db ease_in \| 0db -> -3db \| \}/);
  assert.equal(edit((s, f) => S.removeCurve(s, gain(f))), SONG.replace(/ {2}Lead\.gain.*\n/, ""));
  const point = (f: Song) => ((gain(f).value as A.Curve).items[0] as A.Bar<A.Point>).items[0];
  assert.match(edit((_, f) => S.setPoint(point(f), { level: "-9db", goal: null })), /Lead\.gain \{ -9db \| \}/);
  assert.match(edit((_, f) => S.setPoint(point(f), { ease: "ease_out" })), /-6db -> 0db ease_out \|/);
});

test("definitions, macros and imports", () => {
  const defs = (f: Song) => D.definitions(f).all, def = (f: Song, name: string) => defs(f).find((d) => d.name === name)!;
  assert.deepEqual(defs(parse(SONG).file).map((d) => [d.name, d.sort, d.uses.map((u) => u.track)]), [["soft", "value", []], ["riff", "notes", ["Lead"]]]);
  assert.match(edit((_, f) => D.renameDefinition(f, def(f, "riff"), "hook")), /let hook = [^]*\( \$hook \| \)\*2/);
  assert.equal(edit((s, f) => D.removeDefinition(s, def(f, "soft"))), SONG.replace("let soft = !p\n", ""));
  refused("taken", (s, f) => D.removeDefinition(s, def(f, "riff")));
  const macro = edit((s, f) => D.applyMacro(s, channelOf(f, "Bass") as A.Track, "Transpose(12st)"));
  assert.match(macro, /apply: Transpose\(12st\)/);
  const call = (f: Song) => ((channelOf(f, "Bass") as A.Track).items.find((i) => i.kind === "apply") as { calls: A.Call[] }).calls[0];
  assert.match(edit((s, f) => D.putArgument(s, call(f), ["by"], "by", "-12st"), macro), /Transpose\(by: -12st\)/);
  assert.ok(!/apply/.test(edit((s, f) => D.removeStage(s, f, call(f)), macro)));
  // A shared module takes the fragment, and the song imports it.
  const file = parse(SONG).file, module = SONG.slice(def(file, "riff").node.from, def(file, "riff").node.to);
  const bare = SONG.replace("let soft = !p\n", ""), song = applied(bare, D.addImport(bare, parse(bare).file, "riffs.soraoto")).replace(/let riff.*\n/, "");
  const read = (uri: string) => (uri === "riffs.soraoto" ? module : undefined), made = compile(song, { catalog, read, uri: "song.soraoto" });
  assert.deepEqual(made.diagnostics.filter((d) => d.severity === "error"), []);
  assert.equal(made.song.tracks[0].events.length, make(SONG).song.tracks[0].events.length);
  assert.deepEqual(D.renameImport(parse(song).file, "riffs.soraoto", "hooks.soraoto").map((c) => c.text), ['"hooks.soraoto"']);
});

const folder = new URL("../public/songs/", import.meta.url);
for (const name of readdirSync(folder).filter((f) => f.endsWith(".soraoto"))) test(`names, order and mixing of ${name}`, () => {
  const source = readFileSync(new URL(name, folder), "utf8"), file = parse(source).file, tracks = channelsOf(file).filter((c) => c.kind === "track"), one = tracks[Math.floor(tracks.length / 2)], section = sectionsOf(file).at(-1)!.name.text;
  const same = (a: string, b: string) => { const plain = (s: string) => JSON.stringify(make(s).song.tracks.map((t) => t.events.map((e) => [`${e.start}`, `${e.duration}`, e.velocity]))); assert.equal(plain(a), plain(b)); };
  const renamed = edit((_, f) => S.rename(f, "channel", nameOf(one), "Zed"), source);
  assert.equal(edit((_, f) => S.rename(f, "channel", "Zed", nameOf(one)), renamed), source);
  assert.equal(edit((_, f) => S.rename(f, "section", "Zed", section), edit((_, f) => S.rename(f, "section", section, "Zed"), source)), source);
  edit((s, f) => S.removeChannel(s, f, nameOf(one)), source);
  edit((s, f) => S.copyTrack(s, f, nameOf(one), "Zed"), source);
  same(edit((s, f) => S.setSteps(s, f, S.steps(s, f)), source), source);
  if (M.effectsOf(one).length) edit((s, f) => M.removeEffect(s, f, nameOf(one), 0), source);
});
