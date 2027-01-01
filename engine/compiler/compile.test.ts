// Compiles the conformance cases of the specification and compares every value with the one worked out by hand.
// node engine/compiler/compile.test.ts [seed]
import { readFileSync, readdirSync } from "node:fs";
import { exampleTexts } from "../../tools/soraoto-grammar/grammar.ts";
import { makeCatalog } from "../build-catalog.ts";
import { compile, type Options, type Performance, type Song } from "./index.ts";

let failures = 0, seed = Number(process.argv[2] ?? 1);
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296, root = new URL("../../", import.meta.url);
const is = (label: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `\n  got  ${a}\n  want ${b}`}`);
};
const catalog = await makeCatalog(), build = (source: string, more: Partial<Options> = {}) => compile(source, { catalog, ...more });
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"], round = (n: number) => Math.round(n * 1000) / 1000;
const pitch = (p: number) => NAMES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);
/** `C4 0 1 .65` is pitch, start, length and strength. */
const note = (e: Performance) => `${e.pitch === undefined ? e.drum : pitch(e.pitch)} ${round(e.start.value)} ${round(e.duration.value)} ${round(e.velocity)}`;
const track = (song: Song, name: string) => song.tracks.find((t) => t.name === name)!, channel = (song: Song, name: string) => song.channels.find((c) => c.name === name)!;
const errors = (source: string, more?: Partial<Options>) => build(source, more).diagnostics.filter((d) => d.severity === "error").map((d) => `${source.slice(d.from, d.to)}: ${d.message}`);
const LEAD = "track Lead { sound: SoraotoSynth.ep_keys }\n";
/** Notes of `Lead` in one section. */
const lead = (pattern: string, bars = 1, more = "", top = "") => { const s = `${LEAD}${top}\nsection A ${bars} { Lead ${pattern} ${more} }`, r = build(s), bad = r.diagnostics.map((d) => `${d.severity} ${s.slice(d.from, d.to)}: ${d.message}`); return bad.length ? bad : track(r.song, "Lead").events.map(note); };

// §67.1: the cases of the specification, read from its text
const text = readFileSync(new URL("docs/specs/soraotoDSL/spec/09-conformance.md", root), "utf8");
const under = (heading: string) => [...text.slice(text.indexOf(heading)).split(/\n### /)[0].matchAll(/^```(?:soraoto|text)\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
const [good, macros] = under("### 67.1.1"), [wrong] = under("### 67.1.3"), [order] = under("### 67.1.5"), [contained] = under("### 67.1.6");
{
  const { song, diagnostics } = build(good), l = track(song, "Lead").events.map(note);
  is("§67.1.1 has no error", diagnostics.filter((d) => d.severity === "error"), []);
  is("§67.1.1 places the sections", song.sections.map((s) => `${s.name} ${s.occurrence} ${s.startBar} ${s.start.value}`), ["Verse 0 1 0", "Chorus 0 5 16", "Chorus 1 7 24", "LastChorus 0 9 32"]);
  is("§67.1.1 replaces bar 4 and plays the pickup over it", l.slice(24, 29), ["C5 12 4 0.52", "G4 14.5 0.5 0.52", "A4 15 0.5 0.52", "B4 15.5 0.5 0.52", "C5 16 2 0.52"]);
  is("§67.1.1 moves the last chorus", l.slice(-6), ["A4 30.5 0.5 0.52", "B4 31 0.5 0.52", "C#5 31.5 0.5 0.52", "D5 32 2 0.52", "D5 34 2 0.52", "F#5 36 4 0.52"]);
  is("§67.1.1 follows the chords", track(song, "Piano").events.slice(5, 10).map(note), ["C4 4 4 0.65", "F4 4 4 0.65", "A4 4 4 0.65", "F2 4 2 0.65", "C3 6 2 0.65"]);
}
{
  const { song, diagnostics } = build(["A", "B", "C1", "D1", "E1", "F1", "G1", "H1"].map((n) => `track ${n} { sound: SoraotoSynth.ep_keys }\n`).join("") + macros), of = (name: string, n: number) => track(song, name).events.slice(0, n).map(note);
  is("standard macros have no error", diagnostics, []);
  is("Humanize and Quantize keep the grid", track(song, "A").events.map((e) => e.start.value), Array.from({ length: 32 }, (_, i) => i / 2));
  is("Swing, Transpose and Accent", of("B", 5), ["C5 0 0.5 0.747", "C5 0.6 0.5 0.65", "C5 1 0.5 0.65", "C5 1.6 0.5 0.65", "C5 2 0.5 0.747"]);
  is("Arpeggio", of("C1", 4), ["C4 0 0.5 0.8", "E4 0.5 0.5 0.8", "G4 1 0.5 0.8", "C4 1.5 0.5 0.8"]);
  is("BassRoot", of("D1", 4), ["C2 0 4 0.8", "F2 4 4 0.8", "G2 8 4 0.8", "C2 12 4 0.8"]);
  is("WalkingBass goes to the next root", of("E1", 5), ["C2 0 1 0.8", "E2 1 1 0.8", "G2 2 1 0.8", "F#2 3 1 0.8", "F2 4 1 0.8"]);
  is("voicings stay in their range", ["F1", "G1"].map((n) => track(song, n).events.every((e) => e.pitch! >= 48 && e.pitch! <= 72)), [true, true]);
  is("GuitarStrum makes guitar notes", [...new Set(track(song, "H1").events.map((e) => e.type)), track(song, "H1").family], ["Guitar", "note"]);
}
{
  const chords = (progression: string, bars: number, macro: string) => { const s = `${LEAD}section A ${bars} { chords { ${progression} } Lead = chords |> ${macro} }`, r = build(s); return r.diagnostics.length ? r.diagnostics.map((d) => d.message) : Array.from({ length: bars }, (_, i) => track(r.song, "Lead").events.filter((e) => e.start.value === 4 * i)); };
  const piano = (progression: string, bars: number, more: string) => chords(progression, bars, `PianoVoicing(range: c3..c5, ${more})`).map((x) => (typeof x === "string" ? x : x.map((e) => pitch(e.pitch!)).join(" ")));
  is("voice_leading: smooth is the default", piano("C | F | G7 | Am |", 4, "voices: 3"), piano("C | F | G7 | Am |", 4, "voices: 3, voice_leading: smooth"));
  is("voice_leading: smooth", piano("C | F | Dm |", 3, "voices: 3"), ["C4 E4 G4", "C4 F4 A4", "D4 F4 A4"]);
  is("no tone of a chord is left out", piano("Cmaj7 | Am7 | Dm7 | G7 |", 4, "voices: 4"), ["B3 C4 E4 G4", "A3 C4 E4 G4", "A3 C4 D4 F4", "G3 B3 D4 F4"]);
  is("voice_leading: fixed keeps the inversion", piano("C | F | Dm |", 3, "voices: 3, voice_leading: fixed"), ["C4 E4 G4", "F3 C4 A4", "D3 F4 A4"]);
  {
    // Every chord after every other: root, third and seventh are there, and `fixed` keeps the degree at the bottom, or takes the root.
    const KINDS: Record<string, number[]> = { "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], sus4: [0, 5, 7] }, ROOTS: [string, number][] = [["C", 0], ["Eb", 3], ["F", 5], ["A", 9]], all = ROOTS.flatMap(([n, root]) => Object.entries(KINDS).map(([k, tones]) => ({ text: n + k, root, tones })));
    const bad: string[] = [];
    for (const leading of ["smooth", "fixed"]) for (let i = 0; i < all.length; i++) {
      const row = all.map((_, k) => all[(i + 7 * k) % all.length]), got = chords(`${row.map((c) => c.text).join(" | ")} |`, row.length, `PianoVoicing(range: c3..c5, voices: 4, voice_leading: ${leading})`).map((x) => (typeof x === "string" ? [] : x.map((e) => e.pitch!)));
      const at = row[0].tones.indexOf((((got[0]?.[0] ?? 0) - row[0].root) % 12 + 12) % 12);
      row.forEach((c, k) => { const have = got[k].map((p) => ((p - c.root) % 12 + 12) % 12); if (c.tones.some((t) => !have.includes(t)) || have.some((t) => !c.tones.includes(t)) || (leading === "fixed" && have[0] !== (at === 1 && c.tones[1] === 5 !== (row[0].tones[1] === 5) ? 0 : c.tones[at] ?? 0))) bad.push(`${leading} ${c.text}: ${got[k].map(pitch)}`); });
    }
    is("voicings have every tone, and fixed keeps the inversion", bad, []);
  }
  is("voice_leading: nearest is gone", piano("C |", 1, "voice_leading: nearest").length, 1);
  const guitar = (progression: string, bars: number, style: string) => chords(progression, bars, `GuitarVoicing(style: ${style})`).map((x) => (typeof x === "string" ? x : [6, 5, 4, 3, 2, 1].map((n) => x.find((e) => e.values.string === n)?.values.fret ?? "x").join(" ")));
  is("style: compact", guitar("F | G | C | Am | C/E |", 5, "compact"), ["1 3 3 2 1 1", "3 5 5 4 3 3", "x 3 5 5 5 3", "5 7 7 5 5 5", "x 7 5 5 5 x"]);
  is("style: compact cannot stretch over nothing", guitar("C |", 1, "compact, max_fret_span: 0").length, 1);
  is("GuitarVoicing has no voice_leading", guitar("C |", 1, "open, voice_leading: smooth").length, 1);
}
{
  const s = `${LEAD}track Bass { sound: SoraotoSynth.ep_keys }\nsection Verse 1 { Lead { c4:4 | } }\n${wrong}`, found = build(s).diagnostics.filter((d) => d.severity === "error"), lines = s.split("\n");
  const at = (from: number) => s.slice(0, from).split("\n").length - 1;
  is("§67.1.3 has one error in each line", lines.flatMap((l, i) => { const n = found.filter((d) => at(d.from) === i).length; return i > 2 && l && n !== 1 ? [`${n}: ${l}`] : []; }), []);
}
{
  const { song } = build(order), v = track(song, "Lead").events.map(note);
  is("§67.1.5 runs the macros in order", v, ["C5 0 1 0.75", "D5 1 1 0.5", "E5 2 1 0.75", "F5 3 1 0.5", "D5 4 1 0.75", "E5 5 1 0.5", "F#5 6 1 0.75", "G5 7 1 0.5"]);
  is("§67.1.5 voices the moved chord", track(song, "Keys").events.slice(3).map((e) => pitch(e.pitch!)), ["D4", "F#4", "A4"]);
  const shape = (preset: string) => JSON.stringify(build(order.replaceAll(/SoraotoSynth\.\w+/g, `SoraotoSynth.${preset}`)).song.tracks, (k, v) => (k === "sources" ? undefined : v));
  is("§67.1.5 does not look at the preset", Object.keys(catalog.SoraotoSynth.presets).filter((p) => shape(p) !== shape("ep_keys")), []);
}
{
  const s = LEAD + contained, { song, diagnostics } = build(s);
  is("§67.1.6 reports one error", diagnostics.map((d) => s.slice(d.from, d.from + 8)), ["g | g4 f"]);
  is("§67.1.6 keeps the other bars", track(song, "Lead").events.map(note), ["C4 0 1 0.65", "D4 1 1 0.65", "E4 2 1 0.65", "F4 3 1 0.65", "G4 8 1 0.65", "F4 9 1 0.65", "E4 10 1 0.65", "D4 11 1 0.65"]);
}
{
  // §67.1.4: which notes change their names, and with them their random parts
  const song = (a: string, b = "@4 c4 d e f | g4 a b c5 | c5 b4 a g |", kick = "x...x...x...x... |") => `track Lead { sound: SoraotoSynth.ep_keys humanize { timing: 9ms velocity: 0.1 seed: 7 } }\ntrack Drums { sound: SoraotoDrums }\nsection A 4 { Lead { voice X { ${b} } voice Y { ${a} } } Drums { Kick: ${kick} Hat: x.x.x.x.x.x.x.x. | } }`;
  const names = (s: string, t: string) => new Map(track(build(s).song, t).events.map((e) => [e.id.hex, `${round(e.start.value * 1e4)}`]));
  const changed = (s: string, t = "Lead") => { const old = names(song("c3:4 |"), t), now = names(s, t); return [...now.keys()].filter((k) => !old.has(k)).length; }, bars = "@4 c4 d e f | g4 a b c5 | c5 b4 a g |";
  is("§67.1.4 spaces and comments change nothing", changed(song("c3:4 |", ` /* x */ ${bars.replaceAll(" ", "\n ")}`)), 0);
  is("§67.1.4 another voice changes nothing", [changed(song("d3:4 |")), changed(song("@8 d3*8 |")) - 7], [0, 0]);
  is("§67.1.4 pitch, length and strength change nothing", changed(song("c3:4 |", "@4 c4 d!0.2 e f | a4 a b:2 | c5 b4 a g |")), 0);
  is("§67.1.4 a new note names those after it", changed(song("c3:4 |", "@4 c4 d @8 e e @4 f | g4 a b c5 | c5 b4 a g |")), 1);
  is("§67.1.4 a new bar names those after it", changed(song("c3:4 |", "@4 c4 d e f | c4:4 | g4 a b c5 | c5 b4 a g |")), 4);
  is("§67.1.4 a drum lane names its own cells", changed(song("c3:4 |", undefined, "x...x...x.x.x... |"), "Drums"), 1);
  const a = track(build(song("c3:4 |")).song, "Lead").events, b = track(build(song("d3:4 |", bars.replace("g4 a", "g5 a"))).song, "Lead").events;
  is("§67.1.4 the same names give the same random parts", b.map((e) => [e.start.value, e.velocity]), a.map((e) => [e.start.value, e.velocity]));
}

{
  const song = build(`${LEAD}section A 1 { chords { C | } Lead = chords |> BassRoot(octave: 2) }\nsection B 1 { chords { F | } Lead = A.Lead }`).song;
  is("§32.4 a part from another section follows the chords of its new section", track(song, "Lead").events.map(note), ["C2 0 4 0.8", "F2 4 4 0.8"]);
}

// Notes
is("units, factors, ties and chords", lead("{ @8 !f a4:2 b c#5 d:2 _ e | [c4 e]:4 ~:2 _:2 | }", 2), ["A4 0 1 0.85", "B4 1 0.5 0.85", "C#5 1.5 0.5 0.85", "D5 2 1 0.85", "E5 3.5 0.5 0.85", "C4 4 3 0.85", "E4 4 3 0.85"]);
is("a chord hands on the octave of its first note", lead("{ @4 [b2 d#3 a] c [c3 g] d | }"), ["B2 0 1 0.65", "D#3 0 1 0.65", "A3 0 1 0.65", "C2 1 1 0.65", "C3 2 1 0.65", "G3 2 1 0.65", "D3 3 1 0.65"]);
is("triplets and dots", lead("{ @8t c4 d e @8d f @16 g @4 _:2 | }"), ["C4 0 0.333 0.65", "D4 0.333 0.333 0.65", "E4 0.667 0.333 0.65", "F4 1 0.75 0.65", "G4 1.75 0.25 0.65"]);
is("marks, gate and grace notes", lead("{ @4 c4> d:1{ gate: 0.5 } e{ grace: d4 } f' | }").map((n) => n.split(" ").slice(0, 3).join(" ")), ["C4 0 1", "D4 1 0.5", "D4 1.875 0.125", "E4 2 1", "F4 3 0.5"]);
is("a note that lasts into the next section stops at the same key", (() => { const { song, diagnostics } = build(`${LEAD}section A 1 { Lead { @4 _:3 [c4 e] | ~:3 } }\nsection B 1 { Lead { @4 _ c4 _ d | } }`); return [diagnostics.length, ...track(song, "Lead").events.map(note)]; })(), [0, "C4 3 2 0.65", "E4 3 4 0.65", "C4 5 1 0.65", "D4 7 1 0.65"]);
is("two units before the first note", lead("{ @2 @8 c4*8 | }")[0], "warning @2: Another one before the first note takes its place");
is("the pickup of the first section starts the song early", (() => { const { song } = build(`${LEAD}section A 1 { Lead { pickup { @8 g3 b } c4:4 | } }`); return [song.start.value, song.end.value, ...track(song, "Lead").events.map(note)]; })(), [-1, 4, "G3 -1 0.5 0.65", "B3 -0.5 0.5 0.65", "C4 0 4 0.65"]);
{
  const { song, diagnostics } = build("track Drums { sound: SoraotoDrums }\nlet groove = { Kick: x...x...x...x... | Snare: ....X.......X... | }\nsection A 1 { Drums { $groove Snare: ....r.......f... | } }\nsection B 1 { Drums { !f Hat: x.o.c.g......... | } }");
  is("drums have no error", diagnostics, []);
  is("drum cells", track(song, "Drums").events.map(note), ["Kick 0 0.25 0.8", "Kick 1 0.25 0.8", "Snare 1 0.125 0.75", "Snare 1.125 0.125 0.75", "Kick 2 0.25 0.8", "Snare 2.96 0.04 0.5", "Kick 3 0.25 0.8", "Snare 3 0.25 0.8", "Hat 4 0.25 1", "Hat 4.5 0.25 1", "Hat 5 0.25 1", "Hat 5.5 0.25 0.458"]);
  is("the hat says whether it is open", track(song, "Drums").events.slice(-4).map((e) => `${e.hit} ${e.articulation}`), ["normal closed", "open open", "closed closed", "ghost closed"]);
}

// Tempo, meter and curves
{
  const { song, diagnostics } = build(`tempo: 100\nkey: C.major\nmeter: 3/4\n${LEAD}section A 3 { tempo { 120 | 120 -> 60 ease_in_out | ~ | } Lead { c4:3 | %*2 | } }\nsection B 1 { meter: 6/8 Lead { @8 c4:6 | } }\narrangement { A B(key: 2) }`);
  is("tempo and meter have no error", diagnostics, []);
  is("tempo", song.tempo.map((s) => [s.from.value, s.to.value, s.a, s.b, s.ease]), [[0, 3, 120, 120, "step"], [3, 6, 120, 60, "ease_in_out"], [6, 9, 60, 60, "step"], [9, 12, 100, 100, "step"]]);
  is("meter and key", [song.meters.map((m) => [m.bar, m.at.value, m.numerator, m.denominator]), song.keys.map((k) => [k.at.value, k.key.tonic])], [[[1, 0, 3, 4], [4, 9, 6, 8]], [[0, 0], [9, 2]]]);
}
{
  const { song, diagnostics } = build(`track Lead { sound: SoraotoSynth.ep_keys gain: -3db effects { EQ } send { Room: -12db } }\nbus Room { effects { Reverb.hall } }\nsection A 4 { Lead { c4:4 | %*3 | } Lead.gain { ~ | -6db -> 0db | -1db | % | } Lead.effects.EQ.band1_gain { 0db -> 3db } Lead.send.Room { -12db:3 -6db } Lead.sustain { 1:2 0:2 | %*3 | } Lead.dynamics { p -> f | f | pp | 0.5 | } }\nsection B 1 { Lead { c4:4 | } }`), l = channel(song, "Lead");
  is("curves have no error", diagnostics, []);
  is("curves of a channel", l.automation.map((a) => [a.target.kind, a.segments.map((s) => [s.from.value, s.to.value, s.a, s.b])]), [["gain", [[0, 4, -3, -3], [4, 8, -6, 0], [8, 12, -1, -1], [12, 16, -1, -1]]], ["effect", [[0, 16, 0, 3]]], ["send", [[0, 12, -12, -12], [12, 16, -6, -6]]]]);
  is("a pedal goes up at the end of the section", track(song, "Lead").controls.map((c) => `${c.target} ${c.at.value} ${c.value}`), [0, 2, 4, 6, 8, 10, 12, 14].map((t, i) => `pedal.sustain ${t} ${1 - (i % 2)}`));
  is("dynamics", track(song, "Lead").events.map((e) => e.velocity), [0.35, 0.85, 0.2, 0.5, 0.65]);
}

// Words
{
  const words = `track Vocal { sound: SoraotoSynth.vocal_ah }\nsection A 2 { Vocal { @4 c4 d e f | g4:2 [a c5]:2 | } Vocal.lyrics { "さ く/ら| _" "今日{きょう} ." } Vocal.lyrics 2 { language: "ja-jp" "きゃっ と a-b _ _" } }\narrangement { A A(lyrics: 2) }`, { song, diagnostics } = build(words), v = track(song, "Vocal");
  is("words have no error", [diagnostics, v.family], [[], "vocal"]);
  is("words", v.events.map(({ lyric: l }) => l && `${l.surface}(${l.reading}) ${l.language} ${l.index + 1}/${l.count}${l.wordAfter ? " /" : ""}${l.phraseStart ? " <" : ""}${l.phraseEnd ? " >" : ""}`).map((x) => x ?? "-"),
    ["さ(さ) und 1/1 <", "く(く) und 1/1 /", "ら(ら) und 1/2 >", "ら(ら) und 2/2 >", "今日(きょう) und 1/1 <", "-", "-", "きゃ(きゃ) ja-JP 1/1 <", "っ(っ) ja-JP 1/1", "と(と) ja-JP 1/1", "a-b(a-b) ja-JP 1/3", "a-b(a-b) ja-JP 2/3", "a-b(a-b) ja-JP 3/3", "a-b(a-b) ja-JP 3/3"]);
  is("a melisma has one name", new Set(v.events.slice(-4).map((e) => e.lyric!.unit.hex)).size, 1);
  is("too few words", errors(words.replace(" ._", "").replace('} ."', '}"')).length, 1);
  is("unknown verse", errors(words.replace("lyrics: 2)", "lyrics: 3)")), ["3: A has no lyrics 3"]);
  const moved = (list: string, top = "performance: vocal") => `track V { sound: SoraotoSynth.vocal_ah ${top} }\n${list.includes("$") ? "let late = 20ms\n" : ""}section A 1 { V { @2 c4{ phoneme_offsets: ${list} } d | } }`, of = (list: string) => { const r = build(moved(list)); return [r.diagnostics.map((d) => d.message), track(r.song, "V").events.map((e) => e.values.phoneme_offsets ?? null)]; };
  is("phonemes that move", [of("[-30ms, 0ms, 0.01s]"), of("[$late]"), of("[]")], [[[], [[-0.03, 0, 0.01], null]], [[], [[0.02], null]], [[], [[], null]]]);
  is("phonemes that cannot move so", ["-30ms", "[-30]", "[1/4]", "[10001ms]", `[${Array(65).fill("0ms").join(", ")}]`].map((l) => errors(moved(l)).length), [1, 1, 1, 1, 1]);
  is("as far as phonemes can move", of(`[-10s, ${Array(63).fill("10s").join(", ")}]`)[0], []);
  is("only a voice has phonemes", errors(moved("[10ms]", "performance: guitar")).length, 1);
}

// Families
{
  const { song, diagnostics } = build(`track G { sound: SoraotoSynth.ep_keys performance: guitar }\ntrack V { sound: SoraotoSynth.ep_keys performance: bowed_string { tuning: [e5, a4, d4, g3] } }\ntrack W { sound: SoraotoSynth.ep_keys performance: wind }\ntrack O { sound: SoraotoSynth.ep_keys performance: organ }\ntrack S { sound: SoraotoSynth.ep_keys performance: pedal_steel { tuning: [e4, b3, g#3] pedals: ["A"] } }\ntrack H { sound: SoraotoSynth.ep_keys performance: harp { range: c1..g7 } }
section A 1 { let b = curve { 0st -> 2st } G { @8 e4 g a{ string: 3 } b{ technique: bend bend_curve: $b } [e2 b e3 g# b e4]:4 | } V { g3 a4{ string: 2 } e5 _ | } W { c4{ breath: 0.2 } d:3 | } W.breath { 0.5 -> 1 } O { c4:4 | } O.stop.Flute: true S { e4:4{ string: 1 fret: 0 } | } S.pedal.A: true H { f#4:4 | } H.pedal.F: sharp }`), of = (t: string, ...keys: string[]) => track(song, t).events.map((e) => keys.map((k) => e.values[k]));
  is("families have no error", diagnostics, []);
  is("guitar strings and frets", of("G", "string", "fret"), [[1, 0], [1, 3], [3, 14], [2, 12], [6, 0], [5, 2], [4, 2], [3, 1], [2, 0], [1, 0]]);
  is("a bend over the note", track(song, "G").events[3].curve, [{ at: 0, value: 0, ease: "linear" }, { at: 1, value: 2, ease: "step" }]);
  {
    const bent = (more: string, value: string, name = "pitch_curve") => build(`${LEAD}${more}\nsection A 1 { Lead { @2 c4{ ${name}: ${value} } d | } }`), curve = "{ 0st -> 0.5st:3 1st -> 0st }", own = bent("", `curve ${curve}`);
    is("a curve on the note itself", [own.diagnostics, track(own.song, "Lead").events.map((e) => e.curve)], [[], [[{ at: 0, value: 0, ease: "linear" }, { at: 0.75, value: 1, ease: "linear" }, { at: 1, value: 0, ease: "step" }], undefined]]);
    is("a curve with a name is the same", track(bent(`let up = curve ${curve}`, "$up").song, "Lead").events[0].curve, track(own.song, "Lead").events[0].curve);
    for (const [label, more, value, name] of [["one value", "", "curve { 0 -> 1 }", "expression"], ["a gate", "", "curve { 0 -> 1 }", "gate"], ["bars", "let up = curve { 0st -> 2st | }", "$up", "pitch_curve"], ["units", "", "curve { @8 0st }", "pitch_curve"]]) is(`a curve does not fit: ${label}`, bent(more, value, name).diagnostics.map((d) => d.severity), ["error"]);
  }
  is("bowed strings stay on a string", of("V", "string", "position", "finger"), [[4, 1, 0], [2, 1, 0], [2, 1, 4]]);
  is("a note's own breath wins over the curve", of("W", "breath"), [[0.2], [0.625]]);
  is("organ, pedal steel and harp take their controls", [of("O", "stops"), of("S", "active_pedals"), of("H", "pedals")], [[[["Flute"]]], [[["A"]]], [[[{ pitch_class: 5, accidental: "sharp" }]]]]);
}
is("places on the strings that cannot be", [["guitar", "c2:4"], ["guitar", "e4:4{ string: 1 fret: 3 }"], ["harp", "c4{ technique: gliss }:4"]].slice(0, 2).map(([f, n]) => errors(`track Lead { sound: SoraotoSynth.ep_keys performance: ${f} }\nsection A 1 { Lead { ${n} | } }`).map((e) => e.split(": ").at(-1))), [["This note cannot be played on these strings"], ["This place on the strings gives another pitch"]]);

// Channels
const BAND = `instrument Piano { sound: SoraotoSynth.concert_grand gain: -2db }\ngroup Band { gain: -1db effects { Compressor } apply: Transpose(12st)\n track R { sound: Piano }\n track L { sound: Piano }\n track Bass { sound: SoraotoSynth.ep_keys duck { Drums.Kick: -8db { attack: 5ms } } modulate { sound.filter_cutoff: 100hz { lfo: sine rate: 1/4 } } } }\ntrack Drums { sound: SoraotoDrums send { FX: -6db } }\ntrack More = Drums { gain: -2db }\nbus FX { effects { StereoDelay { time: 1/8d mode: ping_pong feedback_filter { high_pass: 200hz } } } }\n`, PLAY = "section A 1 { R { c4:4 | } L { c3:4 | } L.sustain: 1 Bass { c2:4 | } Drums { Kick: x...x...x...x... | } }\n";
{
  const { song, diagnostics } = build(`${BAND}${PLAY}render Main { format: wav tail_limit: 3s deterministic_dsp: true normalize: overload_only dither: none tracks: [Piano, Bass] }\nexport midi { tracks: [R, L] ppq: 480 }`), bass = channel(song, "Bass");
  is("channels have no error", diagnostics, []);
  is("where channels go", song.channels.map((c) => `${c.name} ${c.kind} ${c.to}`), ["Piano instrument master", "Band group master", "Bass track Band", "Drums track master", "More track master", "FX bus master", "master master undefined"]);
  is("two tracks play one instrument", song.tracks.slice(0, 2).map((t) => [t.channel, t.shared, t.events.map(note)]), [["Piano", true, ["C5 0 4 0.65"]], ["Piano", true, ["C4 0 4 0.65"]]]);
  is("the pedal of the left hand", track(song, "L").controls.map((c) => [c.at.value, c.target, c.value]), [[0, "pedal.sustain", 1], [4, "pedal.sustain", 0]]);
  is("ducking by a drum lane", bass.ducks.map((d) => [d.from, d.lane, d.device.values]), [["Drums", "Kick", { attack: 0.005, amount: -8 }]]);
  is("an LFO", bass.modulation.map((m) => [m.target, m.amount, m.lfo, "phase" in m && m.phase]), [[{ kind: "sound", path: "filter_cutoff" }, 100, "sine", 0]]);
  is("a track that begins with another", [channel(song, "More").gain, channel(song, "More").sends.map((s) => [s.to, s.gain])], [-2, [["FX", -6]]]);
  const echo = channel(song, "FX").effects[0].values;
  is("an echo in the tempo", [(echo.time as { beats: { value: number } }).beats.value, echo.ping_pong, echo.mix, echo.feedback_high_pass], [0.75, true, 0.25, 200]);
  is("render and export", [song.renders, song.midi], [[{ name: "Main", format: "wav", sampleRate: 48000, bitDepth: 24, normalize: "overload_only", dither: "none", deterministic: true, ditherSeed: 0, tailLimit: 3, tap: "post_fader", channels: ["Piano", "Bass"] }], { ppq: 480, mpe: "auto", tracks: ["R", "L"] }]);
}
const about = (text: string) => build(`${text}\n${BAND}${PLAY}`).song;
is("what the song says of itself", [about('artist: "A" composer: "作曲者" genre: "" copyright: "©" comment: "a\\nb"').info, about("").info], [{ artist: "A", composer: "作曲者", copyright: "©", comment: "a\nb" }, {}]);
is("the longest text about a song", about(`genre: "${"曲".repeat(2666)}ab"`).info.genre?.length, 2668);
is("texts about a song that cannot be", [`artist: "${"曲".repeat(2667)}"`, `title: "${"a".repeat(8001)}"`, 'comment: "a\\u{0}"', 'artist: "A" artist: "B"', "genre: jazz"].map((t) => errors(`${t}\n${BAND}${PLAY}`).length), [1, 1, 1, 1, 1]);
is("formats of a render", ["flac", "wavpack", "wav"].map((f) => build(`${BAND}${PLAY}render M { format: ${f} bit_depth: 24bit }`).song.renders[0].format), ["flac", "wavpack", "wav"]);
is("formats that a render cannot have", ["format: opus", "format: flac bit_depth: 32bit", "bit_depth: 32bit format: flac"].map((f) => errors(`${BAND}${PLAY}render M { ${f} }`).length), [1, 1, 1]);
is("where stems are taken", [build(`${BAND}${PLAY}render S { tracks: [Drums] tap: pre_effects }`).song.renders[0].tap, errors(`${BAND}${PLAY}render S { tap: pre_fader }`), errors(`${BAND}${PLAY}render S { tracks: [R] tap: post }`).length], ["pre_effects", ["pre_fader: tap needs tracks, such as tracks: [Lead]"], 2]);
is("what a shared instrument takes from its tracks", errors(BAND.replace("track L { sound: Piano }", "track L { sound: Piano gain: 1db }") + PLAY.replace("L.sustain: 1", "L.pan: 0.5")), ["gain: 1db: L plays the shared instrument Piano. Write gain there", "L.pan: L plays the shared instrument Piano. Write Piano.pan"]);
is("a sound cannot come back to itself", errors(`bus A { send { B: 0db } }\nbus B { send { A: 0db } }\n${LEAD}section S 1 { Lead { c4:4 | } }`), ["A: 0db: The sound of B would come back to itself through A"]);
{
  const drums = (outputs: string, more = "") => `track Drums { sound: SoraotoDrums.pop outputs { ${outputs} } }\nbus Kicks { }\ngroup Kit { track Lead { sound: SoraotoSynth.ep_keys } }\n${more}section S 1 { Drums { Kick: x...x... | Snare: ..x...x. | } Lead { c4:4 | } }`, last = (outputs: string) => errors(drums(outputs)).map((e) => e.split(": ").at(-1));
  is("outputs of an instrument", [errors(drums("kick: Kicks snare: Kit hat: Kit")), channel(build(drums("snare: Kit kick: Kicks")).song, "Drums").outputs.map((o) => [o.output, o.id, o.to])], [[], [["snare", 4, "Kit"], ["kick", 3, "Kicks"]]]);
  is("outputs that cannot be", ["kik: Kicks", "main: Kicks", "kick: Kicks kick: Kit", "kick: Kiks", "kick: Drums", "kick: Lead"].map(last), [["SoraotoDrums has no output kik, did you mean kick?"], ["The main output is the sound of Drums itself, so it has no other way"], ["There is another kick"], ["There is no bus or group Kiks, did you mean Kicks?"], ["There is no bus or group Drums"], ["There is no bus or group Lead"]]);
  const one = (track: string, top = "") => errors(`${top}${track}\nbus B { }\nsection S 1 { T { c4:4 | } }`).map((e) => e.split(": ").at(-1));
  is("outputs where there are none", [one("track T { sound: SoraotoSynth.ep_keys outputs { kick: B } }"), one("track T { sound: P outputs { kick: B } }", "instrument P { sound: SoraotoDrums.pop }\n"), one("group G { outputs { kick: B } track T { sound: SoraotoSynth.ep_keys } }"), one("track T { sound: P }", "instrument P { sound: SoraotoDrums.pop outputs { kick: B } }\n")], [["SoraotoSynth has only one output"], ["T plays the shared instrument P. Write outputs there"], ["A group has no outputs"], []]);
  is("a track that begins with one that has outputs", channel(build(drums("kick: Kicks", "track More = Drums { gain: -2db }\n")).song, "More").outputs.map((o) => o.to), ["Kicks"]);
}
{
  const along = (settings: string, more = "") => errors(`track Lead { sound: SoraotoSynth.ep_keys modulate { sound.filter_cutoff: 500hz { ${settings} } } }\n${more}section S 1 { Lead { c4:4 | } }`), full = "envelope { attack: 10ms decay: 0.1s sustain: 0.7 release: 200ms }";
  is("an envelope", [along(full), build(`track Lead { sound: SoraotoSynth.ep_keys modulate { sound.filter_cutoff: 500hz { ${full} } } }\nsection S 1 { Lead { c4:4 | } }`).song.channels[0].modulation.map((m) => [m.amount, m.envelope])], [[], [[500, { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.2 }]]]);
  is("what starts an envelope", ["multi", "single"].map((v) => build(`track Lead { sound: SoraotoSynth.ep_keys modulate { sound.filter_cutoff: 500hz { ${full.replace("}", `trigger: ${v} }`)} } }\nsection S 1 { Lead { c4:4 | } }`).song.channels[0].modulation[0].envelope?.trigger), ["multi", "single"]);
  is("wrong triggers", ["trigger: mono", "trigger: 1", "trigger: single trigger: multi"].map((v) => along(full.replace("}", `${v} }`)).map((e) => e.split(": ").at(-1))), [["trigger is one of multi, single"], ["trigger is one of multi, single"], ["There is another trigger"]]);
  is("wrong envelopes", [full.replace("decay: 0.1s", ""), full.replace("0.7", "2"), full.replace("10ms", "-1ms"), full.replace("10ms", "1/4"), full.replace("attack", "hold"), `${full} rate: 1/4`, "envelope: 1"].map((s) => along(s).map((e) => e.split(": ").at(-1))), [
    ["An envelope needs decay"], ["sustain is from 0 to 1"], ["attack needs a time like 10ms, not one below 0"], ["attack needs a time like 10ms, not a length"], ["An envelope has attack, decay, sustain, release and trigger, not hold"], ["An envelope stands alone, without rate"], ["envelope needs a block with attack, decay, sustain and release"]]);
  const place = (what: string, notes = "c4:4", sound = "") => errors(`${what} { ${sound} effects { Gain } modulate { effects.Gain.gain: 3db { ${full} } } }\ntrack Lead { sound: SoraotoSynth.ep_keys }\nsection S 1 { Lead { ${notes} | } }`).map((e) => e.split(": ").at(-1));
  is("envelopes where no notes are", [place("bus B"), place("master"), place("track T"), place("instrument I", "c4:4", "sound: SoraotoSynth.ep_keys")], [["Notes start an envelope, and B has none. Write it in a track"], ["Notes start an envelope, and master has none. Write it in a track"], ["T plays no notes, so nothing starts this envelope"], ["I plays no notes, so nothing starts this envelope"]]);
}
is("wrong values", errors(`track Lead { sound: SoraotoSynth.ep_kez gain: 3 pan: 2 effects { EQ.warm Reverb { decay: 3hz sise: 1 } } send { Rom: 0db } }\nbus Room { }\nsection S 1 { Lead { c4:4 | } Lead.gian: 0db Lead.mute { false -> true } }`), [
  "SoraotoSynth.ep_kez: SoraotoSynth has no preset ep_kez, did you mean ep_keys?", "3: gain needs decibels like -6db, not a whole number", "2: pan is from -1 to 1", "EQ.warm: EQ has no preset warm", "3hz: decay needs a time like 10ms, not a frequency", "sise: There is no sise", "Rom: There is no bus Rom, did you mean Room?", "Lead.gian: There is no gian in Lead", "false -> true: This has no values in between, so it cannot use ->"]);

// Files
{
  const files: Record<string, string> = { "lib/riffs.soraoto": 'import "deep.soraoto"\nlet riff = { @4 c4 d e f | }\nmacro Up($n: Notes) -> Notes { return $n |> Transpose(12st) }', "lib/deep.soraoto": "let own = 1\nlet bad = { @4 c4:9 | }" }, read = (uri: string) => files[uri], song = `import "lib/riffs.soraoto"\n${LEAD}section A 1 { Lead { $riff } |> Up() }`;
  const { song: s, diagnostics } = build(song, { read });
  is("an imported fragment and macro", [diagnostics.filter((d) => d.severity === "error"), track(s, "Lead").events.map(note)], [[], ["C5 0 1 0.65", "D5 1 1 0.65", "E5 2 1 0.65", "F5 3 1 0.65"]]);
  is("a file that is not there", errors(song.replace("riffs", "rifs"), { read }).length > 0, true);
  is("a plugin that is not there", errors(`import plugin Echo from "x.wasm"\n${LEAD.replace("}", "effects { Echo } }")}section A 1 { Lead { c4:4 | } }`), ["Echo: There is no plugin x.wasm"]);
  is("a plugin that cannot be used, and why", compile(`import plugin Echo from "x.wasm"\n${LEAD.replace("}", "effects { Echo } }")}section A 1 { Lead { c4:4 | } }`, { catalog, plugin: () => "x is switched off" }).diagnostics.map((d) => d.message), ["x is switched off"]);
  { const asked: string[] = []; is("a plugin by its ID", [compile(`import plugin Echo from net.x.my-echo\n${LEAD.replace("}", "effects { Echo } }")}section A 1 { Lead { c4:4 | } }`, { catalog, plugin: (uri) => { asked.push(uri); return undefined; } }).diagnostics.map((d) => d.message), [...new Set(asked)]], [["There is no plugin net.x.my-echo"], ["plugin:net.x.my-echo"]]); }
}

// Songs that want to grow without end stop with one message.
is("limits", [`${LEAD}section A 1000 { Lead { @64 ( c4*64 | )*1000 } }\narrangement { A*100 }`, `${LEAD.replace("}", "performance: guitar { tuning: [b5, a5, g5, f5, e5, d5, c5, b4, a4, g4, f4, e4] frets: 60 } }")}section A 1 { Lead { [c6 d e f g a b c7 d e f g]:4 | } }`].map((s) => errors(s).map((e) => e.split(": ").at(-1))),
  [["This song has too many notes and changes. The rest is left out"], ["There are too many ways to play these notes. Write string for some of them"]]);

// Whole songs
const folder = new URL("web-player/public/songs/", root), songs = readdirSync(folder).filter((f) => f.endsWith(".soraoto")).map((f) => ({ name: f, text: readFileSync(new URL(f, folder), "utf8") }));
is("whole songs have no messages", songs.map((s) => [s.name, build(s.text).diagnostics.map((d) => d.message)]), songs.map((s) => [s.name, []]));
is("the same text gives the same song", songs.filter((s) => JSON.stringify(build(s.text)) !== JSON.stringify(build(s.text))).map((s) => s.name), []);

/** Broken texts give messages with a place, and never stop the compiler. */
const sound = (source: string): string => {
  try {
    const { song, diagnostics } = build(source, { read: () => undefined });
    for (const d of diagnostics) if (!(d.from >= 0 && d.from <= d.to && d.to <= source.length) || !d.message || /undefined|NaN|\[object/.test(d.message)) return `${JSON.stringify(d)}`;
    for (const t of song.tracks) for (const e of t.events) if (!(e.duration.value > 0 && e.velocity >= 0 && e.velocity <= 1 && e.start.compare(song.start) >= 0)) return `${t.name} ${note(e)}`;
    return "";
  } catch (e) { return (e as Error).stack!.split("\n").slice(0, 4).join(" "); }
};
const texts = [...exampleTexts().filter((e) => e.valid && ["file", "section"].includes(e.rule)).map((e) => e.text), `${BAND}${PLAY}`, order, good].map((t) => `${LEAD}track Drums { sound: SoraotoDrums }\ntrack Vocal { sound: SoraotoSynth.ep_keys }\n${t}`);
{
  let bad = "", count = 0;
  const words = texts.flatMap((t) => t.match(/[$\w#.]+|\s+|[^\s\w]/g)!), end = performance.now() + 15_000;
  while (!bad && count < 4000 && performance.now() < end) {
    const parts = texts[Math.floor(random() * texts.length)].match(/[$\w#.]+|\s+|[^\s\w]/g)!;
    for (let n = 1 + Math.floor(random() * 3); n; n--) { const at = Math.floor(random() * parts.length), kind = random(); if (kind < 0.3) parts.splice(at, 1); else parts.splice(at, kind < 0.8 ? 1 : 0, words[Math.floor(random() * words.length)]); }
    const source = parts.join(""), message = sound(source);
    count++;
    if (message) bad = `${message}\n${source}`;
  }
  is(`broken songs (${count})`, bad, "");
}
// Audio clips (§41, §64)
{
  const info = { sha256: "0".repeat(64), sampleRate: 48000, channels: 2, frames: 480000 }, more: Partial<Options> = { audio: (path) => (path === "audio/a.wav" ? info : path === "audio/b.mp3" ? "MP3 cannot be read. Use WAV, FLAC or WavPack" : undefined) };
  const clips = (body: string, settings = "", top = "tempo: 120", bars = 2) => { const s = `${top}\ntrack V { }\nsection A ${bars} { V { audio { ${body} } } ${settings} }`, r = build(s, more); return r.diagnostics.length ? r.diagnostics.map((d) => `${d.severity} ${s.slice(d.from, d.to)}: ${d.message}`) : track(r.song, "V").clips; };
  const brief = (l: ReturnType<typeof clips>) => l.map((c) => (typeof c === "string" ? c : `${c.start.value} ${c.length?.value ?? "-"} ${c.from}-${c.to} ${c.gain}${c.reverse ? " back" : ""}${c.stretch === 1 ? "" : ` x${c.stretch}`}${c.sourceTempo ? ` from ${c.sourceTempo.bpm}` : ""}${c.transpose ? ` ${c.transpose}st` : ""}${c.formant ? ` formant ${c.formant}` : ""}${c.loop ? ` loop ${c.loop.from}-${c.loop.to} x${c.loop.count} ${c.loop.crossfade}` : ""}${c.fadeIn ? ` in ${c.fadeIn.seconds} ${c.fadeIn.curve}` : ""}${c.fadeOut ? ` out ${c.fadeOut.seconds} ${c.fadeOut.curve}` : ""}`));
  const one = (settings: string) => brief(clips(`1.1 "audio/a.wav" { ${settings} }`))[0];
  is("a clip begins at its bar and beat", brief(clips('2.3+1/16 "audio/a.wav" 1.1 "audio/a.wav"')), ["0 - 0-10 0", "6.25 - 0-10 0"]);
  is("a clip has its settings", one("length: 3bars source_start: 1s source_end: 2500ms gain: -2db reverse: true fade_in { duration: 5ms } fade_out { duration: 0.5s curve: equal_power }"), "0 12 1-2.5 -2 back in 0.005 linear out 0.5 equal_power");
  is("a clip changes its length, pitch and formants", [one("stretch: 1.25 transpose: -2.5st formant: 12st"), one("source_tempo: 100"), one("source_tempo: 97.5bpm")], ["0 - 0-10 0 x1.25 -2.5st formant 12", "0 - 0-10 0 from 100", "0 - 0-10 0 from 97.5"]);
  is("a clip has markers", (clips('1.1 "audio/a.wav" { source_tempo: 98 warp { 0.63s: 1/4 1.21s: 1/2 2470ms: 1/1 } } 2.1 "audio/a.wav" { warp { } }') as { warp?: { source: number; target: { value: number } }[] }[]).map((c) => c.warp?.map((m) => [m.source, m.target.value])), [[[0.63, 1], [1.21, 2], [2.47, 4]], undefined]);
  is("a clip is muted", ["mute: true", "mute: false", "gain: 1db"].map((s) => (clips(`1.1 "audio/a.wav" { ${s} }`)[0] as { mute: boolean }).mute), [true, false, false]);
  is("a clip loops", one("source_start: 1s loop { source_start: 2s source_end: 4s repeat: 3 crossfade: 10ms }"), "0 - 1-10 0 loop 2-4 x3 0.01");
  is("a loop has the part of the clip", one("source_start: 1s source_end: 2s length: 1/2 loop { repeat: infinite }"), "0 2 1-2 0 loop 1-2 xInfinity 0");
  is("clips follow the sections and not the key", brief(track(build('key: C major track V { } section A 1 { V { audio { 1.2 "audio/a.wav" } } } arrangement { A A { transpose: 2 } }', more).song, "V").clips), ["1 - 0-10 0", "5 - 0-10 0"]);
  is("a track with a sound plays no audio, and its notes stay", ((s) => [s.diagnostics.map((d) => d.message), track(s.song, "Lead").events.length, track(s.song, "Lead").clips.length])(build(`${LEAD}section A 1 { Lead { @1 c4 | audio { 1.1 "audio/a.wav" } } }`, more)), [["Lead has a sound:, so it cannot play audio. Give the audio a track without one"], 1, 0]);
  for (const [label, settings, want] of [
    ["another setting", "speed: 2", "speed: There is no setting speed"], ["a mute that is a number", "mute: 1", "1: This is true or false"], ["a setting twice", "gain: 1db gain: 2db", "gain: There is another gain"],
    ["a long stretch", "stretch: 2.1", "2.1: stretch is from 0.5 to 2"], ["a stretch in beats", "stretch: 1beat", "1beat: stretch needs a number like 1.25, not a length"], ["a high transpose", "transpose: 12.5st", "12.5st: transpose is from -12st to 12st"],
    ["a transpose without its unit", "transpose: 2", "2: transpose needs semitones like 2st, not a whole number"], ["a low formant", "formant: -13st", "-13st: formant is from -12st to 12st"], ["a tempo of 0", "source_tempo: 0", "0: source_tempo is more than 0"],
    ["a stretch beside the tempo", "stretch: 1 source_tempo: 100", "100: A clip has either stretch or source_tempo, and there is stretch already"], ["warp markers", "warp_markers: 1", "warp_markers: A song writes warp { 0.5s: 1/4 } and not warp_markers"],
    ["warp as a value", "warp: 1", "1: warp takes a block like warp { 0.5s: 1/4 }"], ["warp in a fade", "fade_in { duration: 1s warp: 1 }", "warp: There is no setting warp"], ["a marker behind the part", "source_end: 2s warp { 3s: 1/4 }", "3s: The marker is outside of the part from 0s to 2s that the clip plays"],
    ["a marker at the start", "warp { 0s: 1/4 }", "0s: The marker needs a time after 0s"], ["markers in the wrong order", "warp { 2s: 1/4 1s: 1/2 }", "1s: The marker needs a time after 2s"], ["beats in the wrong order", "warp { 1s: 1/2 2s: 1/2 }", "1/2: The marker is not after the one before it"],
    ["a marker backwards", "reverse: true warp { 9s: 1/4 9.5s: 1/2 }", "9.5s: The marker needs a time before 9s"], ["a marker without beats", "warp { 1s: 2 }", "2: A marker needs a length like 1/4, not a whole number"],
    ["an end behind the file", "source_end: 11s", "11s: audio/a.wav has only 10s"], ["an end before the start", "source_start: 3s source_end: 2s", "2s: source_end is after source_start"],
    ["a length of 0", "length: 0beats", "0beats: A length is more than 0"], ["a time in beats", "source_start: 1beat", "1beat: This needs a time like 1.5s, not a length"],
    ["a loop outside of the clip", "source_start: 3s loop { source_start: 1s repeat: 2 }", "{ source_start: 1s repeat: 2 }: The loop is outside of the part from 3s to 10s that the clip plays"],
    ["a long crossfade", "loop { source_end: 1s repeat: 2 crossfade: 0.6s }", "{ source_end: 1s repeat: 2 crossfade: 0.6s }: crossfade is at most half of the loop, 0.5s"],
    ["an endless loop", "loop { repeat: infinite }", "{ repeat: infinite }: A loop with repeat: infinite needs the length of the clip"], ["a loop without a number", "loop { crossfade: 1ms }", "{ crossfade: 1ms }: loop needs repeat, like repeat: 4"],
    ["a fade without its duration", "fade_in { curve: linear }", "{ curve: linear }: fade_in needs a duration, like duration: 5ms"], ["an unknown curve", "fade_in { duration: 1s curve: round }", "round: This is one of linear, equal_power, ease_in, ease_out"],
  ]) is(`${label} is an error where it stands`, one(settings), `error ${want}`);
  const comps = (body: string, bars = 4) => { const s = `tempo: 120\ntrack V { }\nsection A ${bars} { V { takes { ${body} } } }`, r = build(s, more); return r.diagnostics.length ? r.diagnostics.map((d) => `${s.slice(d.from, d.to)}: ${d.message}`) : track(r.song, "V").comps.map((c) => `${c.takes.map((t) => `${t.name}(${brief(t.clips).join(", ")})`).join(" ")} | ${c.rows.map((x) => `${x.at.value} ${x.take}`).join(", ")} | ${c.crossfade}`); };
  const TAKES = 'take A { 1.1 "audio/a.wav" } take B { 1.2 "audio/a.wav" { gain: -2db } }';
  is("takes and what is heard of them", [comps(`${TAKES} comp { 1.1 A 2.3+1/16 B 4.1 _ }`), comps(`comp { 1.1 comp } crossfade: 0.02s take comp { }`)], [["A(0 - 0-10 0) B(1 - 0-10 -2) | 0 A, 6.25 B, 12 null | 0.005"], ["comp() | 0 comp | 0.02"]]);
  is("mistakes in takes", [`${TAKES}`, `${TAKES} comp { }`, `${TAKES} comp { 1.1 C }`, `${TAKES} comp { 2.1 A 1.1 B }`, `${TAKES} comp { 5.1 A }`, `${TAKES} take A { } comp { 1.1 A }`, `${TAKES} comp { 1.1 A } comp { 1.1 B }`, `${TAKES} crossfade: 5 comp { 1.1 A }`, 'take A { 1.1 "audio/c.wav" } take B { } comp { 1.1 B }'].map((s) => comps(s)[0].replace(/^takes \{.*\}:/s, "takes:")), [
    "takes: takes needs a comp that says which take is heard, like comp { 1.1 A }", "comp { }: takes needs a comp that says which take is heard, like comp { 1.1 A }", "C: There is no take C", "1.1: 1.1 is not after the line before it", "5.1: 5.1 is outside A",
    "A: There is another take A", "comp { 1.1 B }: There is another comp", "5: crossfade needs a time like 10ms, not a whole number", '"audio/c.wav": There is no audio file audio/c.wav']);
  is("a part has one takes, on a track without a sound", [errors(`track V { } section A 1 { V { takes { ${TAKES} comp { 1.1 A } } takes { comp { 1.1 _ } } } }`, more), errors(`${LEAD}section A 1 { Lead { @1 c4 | takes { take A { } comp { 1.1 A } } } }`, more)], [["takes { comp { 1.1 _ } }: A part has only one takes"], ["takes { take A { } comp { 1.1 A } }: Lead has a sound:, so it cannot play audio. Give the audio a track without one"]]);
  is("a missing file, one that cannot be read and a bad path are errors", clips('1.1 "audio/c.wav" 1.1 "audio/b.mp3" 1.1 "../a.wav"'), ['error "audio/c.wav": There is no audio file audio/c.wav', 'error "audio/b.mp3": MP3 cannot be read. Use WAV, FLAC or WavPack', 'error "../a.wav": This needs the path of a file beside the song, like "audio/verse.wav"']);
  is("a clip begins in its section", clips('3.1 "audio/a.wav"'), ["error 3.1: 3.1 is outside A"]);
  is("a shared instrument plays no audio", errors('instrument I { sound: SoraotoSynth.ep_keys } track V { sound: I } section A 1 { V { audio { 1.1 "audio/a.wav" } } }', more).map((e) => e.replace(/^.*?: V/s, "V")), ["V has a sound:, so it cannot play audio. Give the audio a track without one"]);
  is("a section that is not played is checked too", errors('track V { } section A 1 { } section B 1 { V { audio { 1.1 "audio/x.wav" } } } arrangement { A }', more), ['"audio/x.wav": There is no audio file audio/x.wav']);
  // Linear tracks (§41.1)
  const linear = (body: string, song: string) => { const s = `tempo: 120\ntrack V { ${body} }\n${song}`, r = build(s, more), v = r.song.tracks.find((t) => t.name === "V"); return [...r.diagnostics.map((d) => `${d.severity} ${s.slice(d.from, d.to)}: ${d.message}`), ...brief(v?.clips ?? []), ...(v?.comps ?? []).map((c) => `${c.takes.map((t) => `${t.name}(${brief(t.clips).join(", ")})`).join(" ")} | ${c.rows.map((x) => `${x.at.value} ${x.take}`).join(", ")}`)]; };
  const AB = "section A 2 { } section B 1 { meter: 3/4 } arrangement { A*2 B A }", at = (...l: string[]) => `audio { ${l.map((p) => `${p} "audio/a.wav"`).join(" ")} }`;
  is("a linear track counts every bar that is played", linear(at("1.1", "3.2", "5.3", "6.1+1/8"), AB), ["0 - 0-10 0", "9 - 0-10 0", "18 - 0-10 0", "19.5 - 0-10 0"]);
  is("bars are as long as they are where the clip is", linear('audio { 5.1 "audio/a.wav" { length: 2bars } 6.1 "audio/a.wav" { length: 2bars } }', AB), ["16 6 0-10 0", "19 8 0-10 0"]);
  is("a clip after the end stays, and nobody hears it", linear(at("7.4", "8.1", "9.2"), AB), ["warning 8.1: This begins at 8.1, after the end of the song, so nobody hears it", "warning 9.2: This begins at 9.2, after the end of the song, so nobody hears it", "26 - 0-10 0"]);
  is("there are no places before the song or beside a bar", linear(at("1.1-1/8", "5.4", "0.1"), AB), ["1.1-1/8", "5.4", "0.1"].map((p) => `error ${p}: The song has no place ${p}`));
  is("a clip may begin with the pickup", ((r) => [r.diagnostics.map((d) => d.message), brief(track(r.song, "V").clips)])(build(`${LEAD}track V { ${at("1.1-1/8", "1.1-1/4")} } section A 1 { Lead { pickup { @8 c4 } @1 c4 | } }`, more)), [["The song has no place 1.1-1/4"], ["-0.5 - 0-10 0"]]);
  is("a linear track has takes over the whole song", linear(`takes { take A { 1.1 "audio/a.wav" } take B { 5.1 "audio/a.wav" 9.1 "audio/a.wav" } comp { 1.1 A 5.2 B 9.1 _ } }`, AB), ["warning 9.1: This begins at 9.1, after the end of the song, so nobody hears it", "A(0 - 0-10 0) B(16 - 0-10 0) | 0 A, 17 B, 31 null"]);
  is("a linear track has no parts, but curves", [linear("audio { }", 'section A 1 { V { audio { 1.1 "audio/a.wav" } } }'), linear("audio { }", "section A 1 { V.gain { 0db -6db } }")], [["error V: V has its audio in the track, at places of the song. A section cannot have a part for it"], []]);
  is("only a track without a sound has audio, once", [errors(`track V { sound: SoraotoSynth.ep_keys ${at("1.1")} } section A 1 { }`, more), errors(`track V { ${at("1.1")} audio { } } section A 1 { }`, more), errors(`bus R { ${at("1.1")} } section A 1 { }`, more)].map((l) => l.map((e) => e.replace(/^.*?: /, ""))), [["V has a sound:, so it cannot play audio. Give the audio a track without one"], ["There is another audio"], ["A bus has no audio"]]);
  is("a copy of a track has none of its audio", ((r) => ["V", "W"].map((n) => r.song.tracks.find((t) => t.name === n)?.clips.length))(build(`track V { gain: -1db ${at("1.1")} } track W = V { } section A 1 { }`, more)), [1, 0]);
}
is("a section that nobody plays can have a meter", errors("section A 1 { }\nsection B 1 {\n  meter: 3/4\n}\narrangement { A }\n"), []);

process.exitCode = failures ? 1 : 0;
