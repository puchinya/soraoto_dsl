// What macros can do with lists, chords and rhythms (spec §13.1, §18, §19), and macros of the language beside the ones that are built in.
// node engine/compiler/macros.test.ts [--time]
import { readFileSync } from "node:fs";
import { makeCatalog } from "../build-catalog.ts";
import { compile, type Performance, type Song } from "./index.ts";

let failures = 0;
const is = (label: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `\n  got  ${a}\n  want ${b}`}`);
};
const catalog = await makeCatalog(), library = readFileSync(new URL("macros.test.soraoto", import.meta.url), "utf8"), TRACK = "track K { sound: SoraotoSynth.ep_keys }\n";
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"], round = (n: number) => Math.round(n * 1000) / 1000;
const pitch = (p: number) => NAMES[p % 12] + (Math.floor(p / 12) - 1), events = (song: Song) => song.tracks.find((t) => t.name === "K")!.events;
const build = (source: string) => compile(source, { catalog }), note = (e: Performance) => `${pitch(e.pitch!)} ${round(e.start.value)} ${round(e.duration.value)}`;
/** Notes of `K`, or the errors with the words they stand at. */
const play = (source: string, show: (e: Performance) => unknown = note): unknown[] => { const r = build(source), bad = r.diagnostics.filter((d) => d.severity === "error"); return bad.length ? bad.map((d) => `${source.slice(d.from, d.to)}: ${d.message}`) : events(r.song).map(show); };

// Expressions. A value is compared inside the macro, and a note says whether it is right.
const M = "macro M($input: Chords) -> Notes { return $input |> map |$c, $i| {", value = (e: string, chord = "C", more = "") => play(`${TRACK}${more}${M} let ok = ${e}  return note(if $ok { c4 } else { c3 }, $c.time, $c.duration) } }\nsection A 1 { chords { ${chord} | } K = chords |> M() }`, (e) => pitch(e.pitch!) === "C4").map((x) => (x === true ? "yes" : x === false ? "no" : x)).join();
const yes = (label: string, all: (string | [string, string])[], more = "") => is(label, all.flatMap((e) => { const [text, chord] = typeof e === "string" ? [e, "C"] : e, got = value(text, chord, more); return got === "yes" ? [] : [`${text}: ${got}`]; }), []);
const no = (label: string, all: [string, string][], more = "") => is(label, all.map(([e]) => value(e, "C", more)), all.map(([, message]) => message));
yes("operators on lists", [
  "([1, 2, 3] |> map |$x, $i| { $x * $i }) == [0, 2, 6]", "([1, 2, 3] |> filter |$x| { $x != 2 }) == [1, 3]", "([1, 2] |> flat_map |$x| { [$x, $x + 10] }) == [1, 11, 2, 12]", "([1, 2, 3] |> take(2)) == [1, 2]", "([1, 2, 3] |> drop(2)) == [3]",
  "([1, 2, 3] |> fold(10) |$s, $x, $i| { $s + $x * $i }) == 18", "([1, 2, 3] |> scan(0) |$s, $x| { $s + $x }) == [1, 3, 6]", "([4, 5] |> count) == 2", "([1/4, 1/8] |> sum) == 3/8", "([1, 2, 3] |> rotate(1)) == [2, 3, 1]", "([1, 2, 3] |> rotate(-4)) == [3, 1, 2]",
  "([3, 1, 2] |> sort) == [1, 2, 3]", '(["b", "a"] |> sort) == ["a", "b"]', "([[1, 5], [0, 7], [1, 2], [0, 1]] |> sort |$x| { $x[0] }) == [[0, 7], [0, 1], [1, 5], [1, 2]]", "([3, 1, 2] |> sort |$x, $i| { -$i }) == [2, 1, 3]", "([3, 1, 3, 1] |> unique) == [3, 1]",
  "([[2, 1], [1, 5], [1, 4]] |> min_by |$x| { $x[0] }) == [1, 5]", "(0..4 |> map |$i| { $i }) == [0, 1, 2, 3]", "(3..1 |> count) == 0", "(-1..2 |> map |$i| { $i }) == [-1, 0, 1]",
]);
yes("empty lists", ["([] |> count) == 0", "([] |> map |$x| { $x }) == []", "([] |> rotate(3)) == []", "([] |> sort) == []", "([] |> unique) == []", "([] |> min_by |$x| { $x }) == null", "([] |> fold(7) |$s, $x| { $x }) == 7", "[] < [0]"]);
yes("lists are compared and joined", ["[1, 2] < [1, 3]", "[1] < [1, 0]", "[2] > [1, 9]", "[1, 2] <= [1, 2]", "[1, 2] + [3] == [1, 2, 3]", "([[1, c4], [1, c3]] |> min_by |$x| { $x }) == [1, c3]"]);
yes("numbers, pitches and classes", ["root($c) + 14st == pitch_class(d4)", "root($c) - 1st == pitch_class(b2)", "above(root($c), c#4) == c5", "above(root($c), c4) == c4", "below(root($c), b3) == c3", "below(root($c), c4) == c4",
  "near(root($c), f#4) == c4", "near(root($c), g4) == c5", "near(root($c), c5, c3..b4) == c4", "near(root($c), c3, c4..c5) == c4", "near(root($c), c3, c#4..b4) == null", "near(root($c), g4, null) == c5",
  "stack(tones($c), e3) == [c4, e4, g4]", "steps(0/4, 1/2, 3/16) == [0/4, 3/16, 3/8]", "(steps(1/2, 1/4, 1/8) |> count) == 0"]);
yes("tones of a chord", ["(tones($c) |> map |$t| { $t.degree }) == [1, 3, 5]", ["(tones($c) |> map |$t| { [$t.degree, $t.alteration, $t.semitones] }) == [[1, 0, 0st], [3, -1, 3st], [5, -1, 6st], [7, -1, 10st]]", "Cm7b5"], ["(tones($c))[1].pitch_class == pitch_class(c#4)", "A/C#"]]);
const TUNING = "let T = [e4, b3, g3, d3, a2, e2]\n";
yes("shapes on a neck", [
  "(fingerings($c, $T) |> filter |$v| { $v.frets == [0, 1, 0, 2, 3, null] } |> map |$v| { [$v.low, $v.high, $v.muted, $v.sum] }) == [[1, 3, 1, 6]]",
  "(fingerings($c, $T) |> filter |$v| { $v.high - $v.low > 4 || $v.muted > 3 || $v.high > 12 } |> count) == 0", "(fingerings($c, $T, open: false) |> filter |$v| { ($v.frets |> filter |$f| { $f == 0 } |> count) > 0 } |> count) == 0",
  "(fingerings($c, $T, gaps: false) |> filter |$v| { $v.frets[2] == null && $v.frets[1] != null && $v.frets[3] != null } |> count) == 0", ["(fingerings($c, $T, 4, gaps: false, bass: true) |> filter |$v| { $v.frets[5] != null && $v.frets[5] != 0 } |> count) == 0", "C/E"],
  "(fingerings($c, $T) |> scan([[], true]) |$s, $v| { let now = $v.frets |> map |$f| { if $f == null { -1 } else { $f } }  return [$now, $s[0] < $now] } |> filter |$s| { !$s[1] } |> count) == 0",
], TUNING);
no("mistakes in lists and functions", [
  ["([] |> sum) == 0", "sum: sum needs at least one value"], ['([1, "a"] |> sort) == []', "sort: a text and a whole number have no order"], ["(c4 |> count) == 1", "count: count needs events or a list, not a pitch"], ["([1] |> shift(1/8)) == []", "shift(1/8): shift needs events, not a list"],
  ["([1] |> take) == []", "take: take needs count"], ["([1] |> take(1, 2)) == []", "2: take takes 1 arguments"], ["([1] |> rotate(up: 1)) == []", "up: 1: rotate has no up"], ["([1] |> filter |$x| { $x }) == []", "$x: filter needs true or false, not a whole number"],
  ["([1] |> flat_map |$x| { $x }) == []", "$x: flat_map needs a list, not a whole number"], ["([1] |> min_by) == 1", "min_by: min_by needs a block: min_by |$item| { … }"], ["[1] < 2", "[1] < 2: A list cannot be compared with a whole number"],
  ["tones(c4) == []", "c4: tones needs a chord, not a pitch"], ["above(c4, c4) == c4", "c4: above needs a tone or a pitch class, not a pitch"], ["steps(0/4, 1/4, 0/4) == []", "0/4: by is more than 0"], ["near(root($c), c4, 1) == c4", "1: near needs a range like c3..c5, not a whole number"],
  ["fingerings($c, [e2, e4]) == []", "[e2, e4]: tuning goes from the highest string to the lowest one"], ["note(c4, 0/4, 1/4, string: 1) == null", "note(c4, 0/4, 1/4, string: 1): note has both string and fret, or none of them"], ["note(c4, 0/4, 1/4, fret: 1) == null", "note(c4, 0/4, 1/4, fret: 1): note has both string and fret, or none of them"],
  ["(note(c4, 0/4, 1/4)).id == null", "id: This note has no id yet. It gets one when map or flat_map gives it back"], ["(note(c4, 0/4, 1/4) with { chord: null }) == null", "null: There is no chord to change here"],
]);

// `let` with a block
yes("a let with its own lets", ["$f(2) == 7", "$g([3, 1]) == 1", "$h == 3"], "let f($x) = { let a = $x * 2  let b = $a + 3  return $b }\nlet g($l) = { let s = $l |> sort  return $s[0] }\nlet h = { let x = 1  return $x + 2 }\n");
is("a mistake in a block that nobody uses", play(`${TRACK}let f($x) = { let a = $y  return $a }\nsection A 1 { }`), ["$y: There is no $y"]);

// Rhythms, as the table of §67.1.7 has them
const conformance = readFileSync(new URL("../../docs/specs/soraotoDSL/spec/09-conformance.md", import.meta.url), "utf8"), roots = conformance.slice(conformance.indexOf("### 67.1.7")).match(/^```soraoto\n([\s\S]*?)^```$/m)![1].replace("track Lead", "track K");
const loud = (e: Performance) => note(e) + (e.velocity === 1 ? " loud" : ""), rhythm = (chords: string, text: string, { top = "", bars = 1, next = true, show = loud as (e: Performance) => unknown, macro = "" } = {}) =>
  play(`${top}\n${roots}section A ${bars} { chords { ${chords} } K = chords |> Roots("${text}") ${macro} }\nsection B 1 { chords { D | } }\narrangement { A ${next ? "B(key: +2)" : ""} }`, show);
is("§67.1.7 letters, holds and rests", rhythm("C |", "a~b.a~~."), ["C4 0 1", "C5 1 0.5", "C4 2 1.5"]);
is("§67.1.7 a chord begins while a letter is held", rhythm("C:1 F:3 |", ">a~~~~~~~"), ["C4 0 1 loud", "F4 1 3"]);
is("§67.1.7 ^ plays the next chord early", rhythm("C:2 G:2 |", "a~~^b~~~~"), ["C4 0 1.5", "G5 1.5 2.5"]);
is("§67.1.7 > and ^ at the end of a section", rhythm("C |", "a~~~~~.>^a"), ["C4 0 3", "E4 3.5 0.5 loud"]);
is("§67.1.7 > and ^ at the end of the song", rhythm("C |", "a~~~~~.>^a", { next: false }), ["C4 0 3", "C4 3.5 0.5 loud"]);
is("§67.1.7 silence", rhythm("C:2 N.C.:2 |", "a~~~a~a~"), ["C4 0 2"]);
is("§67.1.7 3/4", rhythm("C |", "a~b~b~", { top: "meter: 3/4" }), ["C4 0 1", "C5 1 1", "C5 2 1"]);
is("^ stays on a chord that goes on", rhythm("C | ~ |", "a~~~~~.^a", { bars: 2, next: false }), ["C4 0 3", "C4 3.5 0.5", "C4 4 3", "C4 7.5 0.5"]);
is("~ after a rest stays silent, and a rhythm of two bars is cut at the end", rhythm("C | C | C |", ".~a~~~~~b~~~~~~~", { bars: 3, next: false }), ["C4 1 3", "C5 4 4", "C4 9 3"]);
is("rhythms that are wrong", ["", "a~a", "a~x~~~~~", "a~~~~~>.a", ">>a~~~~~~~", "^^a~~~~~~~", "a~~~~~~~>"].map((r) => rhythm("C |", r)), [
  ["$rhythm: This rhythm is empty"], ["$rhythm: This rhythm is 3/8 bars long. It fills whole bars"], ["$rhythm: This rhythm has a b . ~ > ^, and not x"], ["$rhythm: A letter comes after >, and not ."], ["$rhythm: > stands twice before one letter"], ["$rhythm: ^ stands twice before one letter"], ["$rhythm: A letter comes after >"]]);

// Notes that a macro makes
const made = (body: string, rest = "", show: (e: Performance) => unknown = note, chords = "C", bars = 1, more = "") => play(`${TRACK}macro M($input: Chords) -> Notes { return $input |> flat_map |$c| { ${body} } }\nsection A ${bars} { chords { ${chords} | } K = chords |> M() ${rest} }\n${more}`, show);
const three = "stack(tones($c), c4) |> map |$p| { note($p, $c.time, $c.duration, chord: $c) }", ids = (source: string) => events(build(source).song).map((e) => e.id.hex), song = (macro: string) => `${TRACK}macro M($input: Chords) -> Notes { return $input |> flat_map |$c| { ${three} } }\nsection A 2 { chords { C | G | } K = chords |> ${macro} }`;
is("note makes notes", made(three, "", (e) => `${note(e)} ${e.velocity}`), ["C4 0 4 0.8", "E4 0 4 0.8", "G4 0 4 0.8"]);
is("every note has a name of its own, always the same one", [new Set(ids(song("M()"))).size, ids(song("M()")), ids(song("M()")).filter((_, i) => i % 3 === 0)], [6, ids(song("M()").replace("macro M", "// words\n  macro M")), ids(song("M()").replace("flat_map", "map").replace(three, "note(c4, $c.time, $c.duration)"))]);
is("two items with one name are an error", play(`${TRACK}macro M($input: Notes) -> Notes { return $input |> merge($input) }\nsection A 1 { K { @1 c4 | } |> M() }`).length, 1);
const marks = "macro Mark($input: Notes) -> Notes { return $input |> map |$n| { $n with { velocity: if $n.degree == null { 0.0 } else { $n.degree / 10 } } } }\nmacro Up($input: Notes) -> Notes { return $input |> map |$n| { $n with { pitch: $n.pitch + 1st } } }\nmacro RootOf($input: Notes) -> Notes { return $input |> map |$n| { $n with { velocity: if $n.chord == null { 0.0 } else { if root($n.chord) == pitch_class($n.pitch) { 1.0 } else { 0.5 } } } } }\n";
const degrees = (macro: string, chord = "C", play_ = "A") => play(`${TRACK}${marks}section A 1 { chords { ${chord} | } K = chords |> ${macro} }\narrangement { ${play_} }`, (e) => round(e.velocity * 10));
is("degree follows the pitch", [degrees("ChordVoicing(range: c4..b4, voices: 3) |> Mark()"), degrees("ChordVoicing(range: c4..b4, voices: 3) |> Up() |> Mark()"), degrees("ChordVoicing(range: c4..b4, voices: 3) |> Up() |> Mark()", "Cm")], [[1, 3, 5], [0, 0, 0], [0, 0, 0]]);
is("the chord of a note moves with the section", degrees("ChordVoicing(range: c4..b4, voices: 3) |> Mark()", "C", "A(key: +2)").sort(), [1, 3, 5]);
is("Transpose changes the pitch and not the chord", degrees("ChordVoicing(range: c4..b4, voices: 3) |> Transpose(7st) |> Mark()"), [5, 0, 0]);
is("built-in macros name the chord", ["BassLine()", "WalkingBass(octave: 2, rate: 1/1)", "Arpeggio(rate: 1/1)"].map((m) => degrees(`${m} |> RootOf()`)), [[10], [10], [10]]);

// The chord of the next section
const after = "section B 1 { chords { D | } }\narrangement { A B(key: +2) A }", next = "[note(if $c.next == null { c3 } else { above(root($c.next), c4) }, $c.time, $c.duration)]";
is("next goes on into the next section", made(next, "", note, "C | G", 2, after), ["G4 0 4", "E4 4 4", "G4 12 4", "C3 16 4"]);
is("a section that begins without a chord has no next one", made(next, "", note, "C", 1, "section B 1 { chords { N.C.:2 D:2 | } }\narrangement { A B }"), ["C3 0 4"]);
is("a macro on the chords themselves sees only its own section", play(`${TRACK}macro Last($input: Chords) -> Chords { return $input |> ahead |> filter |$c| { $c.next == null } }\nsection A 2 { chords { C | G | } |> Last() K = chords |> BassLine() }\n${after}`), ["G2 4 4", "G2 16 4"]);
is("ahead leaves nothing behind", [made("[note(c4, $c.time, 1/4)]", "", note), play(`track K { sound: SoraotoSynth.ep_keys humanize { timing: 40ms seed: 3 } }\nmacro M($input: Chords) -> Notes { return $input |> ahead |> flat_map |$c| { [note(above(root($c), c4), $c.time, 1/4), note(above(root($c), c5), $c.time - 1/8, 1/8)] } |> shift(-1/4) |> shift(1/4) }\nsection A 1 { chords { C | } K = chords |> M() |> Humanize(timing: 1/8, seed: 3) |> Transpose(0st) }\n${after.replace(" A }", " }")}`, (e) => pitch(e.pitch!)).sort()], [["C4 0 1"], ["C4", "C5"]]);

// Ends and limits
const circle = "let f($x) = { let y = $x  return $f($y) }\n";
is("circles end", [value("$f(1) == 1", "C", circle), value("$f(1) == 1", "C", "let f($x) = $g($x)\nlet g($x) = [1] |> map |$y| { $f($y) }\n")].map((m) => m.includes("needs itself")), [true, true]);
const MANY = "This makes too many events or values";
is("too many values", ["(0..2000000 |> count) == 0", "(steps(0/4, 2000000/1, 1/4) |> count) == 0", "(0..3000 |> map |$i| { 0..4000 |> count } |> count) == 0", "(0..999999 |> fold([1, 1]) |$s, $i| { $s + $s } |> count) == 0", "(fingerings($c, 0..40 |> map |$i| { c8 - $i * 1st }) |> count) == 0"].map((e) => value(e).endsWith(MANY)), [true, true, true, true, true]);

// Macros of the language beside the ones that are built in
const PROGRESSIONS = ["C | G | Am | F", "Dm7 | G7 | Cmaj7 | Am7", "F | G | Em | Am", "Fmaj7 | E7 | Am7 | C7", "C | Csus4 | C | G/B", "Cm7b5 | F7 | Bbm7 | Eb7", "Cadd9 | Am7 | Dm9 | G9", "Cdim | Caug | C6 | Cm"];
const PAIRS = [
  ...["", "style: open", "style: drop2", "style: drop3", "tones: rootless", "tones: shell", "tones: power"].map((x) => [`ChordVoicing(${x})`, `ChordVoicing(${x})`, `Close(${x})`]), ["fingering, and every shape", "NearGuitar()", "OpenGuitar()"], ["compact guitar", "GuitarVoicing(style: compact, frets: 12, max_fret_span: 4)", "CompactGuitar()"],
  ["GuitarStrum", "GuitarVoicing(style: compact, frets: 12, max_fret_span: 4) |> GuitarStrum()", "CompactGuitar() |> Strum()"], ["BassLine", "BassLine(mode: root)", 'Bass("8~~~~~~~", low: c1)'], ["WalkingBass", "WalkingBass(octave: 2)", "Walking()"],
  ...["up", "down", "up_down", "as_chord"].map((o) => [`Arpeggio ${o}`, `Arpeggio(order: ${o}, octaves: 2)`, `Arp(order: ${o}, octaves: 2)`]),
];
const piece = (chords: string, bars: number, macro: string) => `${library}${TRACK}section A ${bars} { chords { ${chords} | } K = chords |> ${macro} }`, all = (e: Performance) => `${note(e)} ${round(e.velocity)} ${e.values.string ?? ""} ${e.values.fret ?? ""}`;
for (const [name, own, written] of PAIRS) is(`${name} in the language, 32 chords`, PROGRESSIONS.filter((p) => JSON.stringify(play(piece(p, 4, own), all).sort()) !== JSON.stringify(play(piece(p, 4, written), all).sort()) || play(piece(p, 4, own), all).length < 4), []);
for (const name of ["Rhythm", "Beat"]) is(`Rhythm, as ${name}`, play(piece("C:2 G:2", 1, `ChordVoicing(tones: power) |> ${name}("b~c~>a~.^a")`), (e) => `${note(e)} ${round(e.velocity)}`), ["C3 0 1 0.75", "G3 1 1 0.75", "C4 1 1 0.75", "G3 2 1 0.938", "D4 2 1 0.938", "G4 2 1 0.938", "G3 3.5 0.5 0.75", "D4 3.5 0.5 0.75", "G4 3.5 0.5 0.75"]);

// The standard macros that play chords (§19.8.6 to §19.8.12), with the table of §67.1.8
const played = (head: string, bars: number, chords: string, macro: string, more = "") => `${head}${TRACK}section A ${bars} { chords { ${chords} | } K = chords |> ${macro} }\n${more}`, heard = (chords: string, macro: string, head = "", bars = chords.split("|").length) => play(played(head, bars, chords, macro));
/** The pitches of each chord, or the frets from the thickest string on. */
const voiced = (chords: string, macro: string, head = "") => { const out: string[] = []; for (const x of play(played(head, chords.split("|").length, chords, macro), (e) => [e.start.value, pitch(e.pitch!)])) { if (!Array.isArray(x)) return [x]; const i = x[0] / 4; out[i] = out[i] ? `${out[i]} ${x[1]}` : x[1]; } return out; };
const frets = (chords: string, macro = "GuitarVoicing()") => { const out: string[][] = []; for (const x of play(played("", chords.split("|").length, chords, macro), (e) => [e.start.value, e.values.string, e.values.fret])) { if (!Array.isArray(x)) return [x]; (out[x[0] / 4] ??= Array(6).fill("x"))[6 - x[1]] = String(x[2]); } return out.map((x) => x.join(x.some((f) => f.length > 1) ? " " : "")); };
is("ChordVoicing: styles", ["close", "open", "drop2", "drop3"].map((style) => voiced("Cmaj7", `ChordVoicing(style: ${style})`)), [["B3 C4 E4 G4"], ["B3 E4 G4 C5"], ["B3 E4 G4 C5"], ["G3 E4 B4 C5"]]);
is("ChordVoicing: tones", ["full", "rootless", "shell", "power"].map((tones) => voiced("G7 | C | Dsus4 | C9 | F6", `ChordVoicing(tones: ${tones})`).map((x) => [...new Set(String(x).split(" ").map((p) => p.replace(/\d/, "")))].sort().join(" "))), [["B D F G", "C E G", "A D G", "A# C D E", "A C D F"], ["B D F", "C E G", "A D G", "A# D E G", "A C D"], ["B F G", "C E G", "A D G", "A# C E", "A D F"], ["D G", "C G", "A D", "C G", "C F"]]);
is("shell and power have the root below", ["shell", "power"].map((tones) => voiced("C | Am7 | F/A | Bdim", `ChordVoicing(tones: ${tones})`).map((x) => String(x)[0]).join("")), ["CAFB", "CAFB"]);
is("ChordVoicing: voices and bass", [voiced("C9", "ChordVoicing(voices: 5)")[0], voiced("C/E | C", "ChordVoicing(voices: 3, bass: 2)")], ["G3 A#3 C4 D4 E4", ["E2 C4 E4 G4", "C2 C4 E4 G4"]]);
{
  const r = build(played("", 2, "C | G", "ChordVoicing(range: c4..d4)"));
  is("a chord outside the range warns once", [r.diagnostics.map((d) => `${d.severity} ${d.message}`), events(r.song).length], [["warning C does not fit in c4..d4, so it goes outside"], 8]);
}
is("the ends of the range of MIDI", [voiced("C", "ChordVoicing(range: c-1..c0, style: drop2)"), voiced("C", "ChordVoicing(range: f9..g9, style: open)")].map((x) => x.length), [1, 1]);
is("familiar shapes", frets("C | D | E | F | G | A | B | Bb | Ab | Am | Bm | Dm | Em | Gm | Cm | C7 | G7 | B7 | Fmaj7 | Am7 | Csus4 | Dsus2 | Cadd9"), ["x32010", "xx0232", "022100", "133211", "320003", "x02220", "x24442", "x13331", "466544", "x02210", "x24432", "xx0231", "022000", "355333", "x35543", "x32310", "320001", "x21202", "132211", "x02010", "x33011", "xx0230", "x32030"]);
is("shapes that are searched", frets("G/B | C/G | D/F# | C/E | Am/G | F/A | C9 | E9 | Cdim | Bm7b5"), ["x20003", "332010", "200232", "032010", "302210", "x03211", "x32333", "020102", "x31512", "x20201"]);
is("compact with a bass outside the chord", frets("Am/G | C/D | F/G", "GuitarVoicing(style: compact)"), ["3322xx", "x5555x", "xx5565"]);
is("the chord before changes nothing", ["G", "F", "Bbm", "E7"].map((before) => frets(`${before} | C`)[1]), ["x32010", "x32010", "x32010", "x32010"]);
is("other tunings", [voiced("C | F#m", "GuitarVoicing(tuning: [eb4, bb3, gb3, db3, ab2, eb2])"), voiced("G | D7", "GuitarVoicing(tuning: [d4, b3, g3, d3, g2])"), voiced("C | G", "GuitarVoicing(tuning: [a4, e4, c4])")], [["C3 G3 C4 E4 G4", "F#2 C#3 F#3 A3 C#4 F#4"], ["G2 D3 G3 B3 D4", "D3 A3 C4 F#4"], ["C4 G4 E5", "G4 B4 D5"]]);
// Each cost, and sums of them, against a look at every shape.
const COST: Record<string, string> = {
  high: "$v.high", width: "$v.high - $v.low", muted: "$v.muted", sum: "$v.sum", shift: "abs($v.low - $b.low)", lost: "(tones($c) |> filter |$t| { !$sounds($v, $t.pitch_class) } |> count)",
  move: "($v.frets |> map |$f, $i| { if $f == null || $b.frets[$i] == null { 0 } else { abs($f - $b.frets[$i]) } } |> sum)", changes: "($v.frets |> filter |$f, $i| { ($f == null) != ($b.frets[$i] == null) } |> count)",
};
const SOUNDS = "let sounds($v, $pc) = ($v.frets |> filter |$f, $i| { $f != null && pitch_class($T[$i] + (if $f == null { 0 } else { $f }) * 1st) == $pc } |> count) > 0\n";
const ROWS = [["lost", "muted+high", "sum"], ["shift+width", "high"], ["changes", "move"], ["move", "changes", "high", "width", "muted", "sum"]];
is("fingering is the best of every shape", ["C", "G7", "F#m/E", "Dsus4"].flatMap((chord) => ROWS.flatMap((by) => {
  const costs = by.map((x) => x.split("+").map((n) => COST[n]).join(" + ")).join(", ");
  const got = value("$same($c)", chord, `${TUNING}${SOUNDS}let same($c) = { let all = fingerings($c, $T)  let b = $all[40]  let x = fingering($c, $T, $b, [${by.map((x) => `"${x}"`).join(", ")}])  let y = $all |> min_by |$v| { [${costs}, $v.frets |> map |$f| { if $f == null { -1 } else { $f } }] }  return $x.frets == $y.frets }\n`);
  return got === "yes" ? [] : [`${chord} ${by}: ${got}`];
})), []);
yes("fingering without a shape", ["fingering($c, $T, frets: 0) == null"], TUNING);
no("mistakes of fingering", [["fingering($c, $T, by: [\"mutes\"]) == null", '["mutes"]: by has move, changes, shift, high, width, muted, sum, lost, and not mutes, did you mean muted?'], ["fingering($c, $T, by: [1]) == null", "[1]: fingering needs a list of texts, not a list"], ["fingering($c, $T, 3) == null", "3: fingering needs a shape, not a whole number"]], TUNING);

is("BassLine: degrees", heard("C7:2 Dsus4/A:2", 'BassLine("1.3.5.8.1.3.5.7.", cell: 1/16)').map((x) => String(x).split(" ")[0]).join(" "), "C2 E2 G2 C3 A1 G2 A2 D2");
is("BassLine: lent degrees", ["C", "C6", "Csus4", "Gsus2"].map((c) => heard(c, 'BassLine("1357", cell: 1/4)').map((x) => String(x).split(" ")[0]).join(" ")), ["C2 E2 G2 C3", "C2 E2 G2 A2", "C2 F2 G2 C3", "G2 A2 D3 G3"]);
is("a chord changes inside a letter", heard("C:2 G:2 | F", 'BassLine("1~~8~~~^1")'), ["C2 0 1.5", "C3 1.5 0.5", "G3 2 1.5", "F2 3.5 0.5", "F2 4 1.5", "F3 5.5 2", "F2 7.5 0.5"]);
is("Arpeggio: an order of numbers", heard("C7", 'Arpeggio(rate: 1/4, order: "1425")').map((x) => String(x).split(" ")[0]), ["C4", "A#4", "E4", "C5"]);
is("mistakes", ['Arpeggio(order: "102")', "Arpeggio(order: 3)", 'BassLine("12345678")', 'BassLine("111")', "ChordVoicing(voices: 13)", "ChordVoicing(range: c5..c3)", 'ChordVoicing() |> GuitarStrum()', 'ChordVoicing() |> Rhythm()', 'GuitarVoicing() |> GuitarStrum("DXDXDXDX")'].map((m) => heard("C", m).join()), [
  '"102": order has the numbers 1 to 9, counted from the lowest note', "3: order is one of up, down, up_down, as_chord, or a text", '"12345678": This rhythm has 1 3 5 7 8 . ~ > ^, and not 2', '"111": This rhythm is 3/8 bars long. It fills whole bars', "13: voices is at most 12", "c5..c3: The lower end of range comes first",
  "GuitarStrum(): GuitarStrum needs notes with strings. Use GuitarVoicing first", "Rhythm(): Rhythm needs pattern", '"DXDXDXDX": This rhythm has D U . ~ > ^, and not X']);
// Strokes stay as fast with two chords in a bar, and fit other meters.
const strokes = (chords: string, macro: string, head = "", bars = 1, more = "") => [...new Set(play(played(head, bars, chords, macro, more), (e) => `${round(Math.floor(e.start.value * 2 + 0.001) / 2)}`))].join(" ");
is("strokes", [strokes("C", "GuitarVoicing() |> GuitarStrum()"), strokes("C:2 G:2", "GuitarVoicing() |> GuitarStrum()"), strokes("C", "GuitarVoicing() |> GuitarStrum()", "meter: 3/4\n"), strokes("C", "GuitarVoicing() |> GuitarStrum()", "meter: 6/8\n"), strokes("C", "GuitarVoicing() |> GuitarStrum()", "meter: 5/16\n")], ["0 1 1.5 2.5 3", "0 1 1.5 2.5 3", "0 1 1.5 2.5", "0 1 1.5 2.5", "0"]);
is("the shape changes with the chord", play(played("", 1, "C:2 G:2", 'GuitarVoicing() |> GuitarStrum("D~~~~~~~", spread: 0/1)'), (e) => `${e.start.value} ${pitch(e.pitch!)}`), ["0 C3", "0 E3", "0 G3", "0 C4", "0 E4", "2 G2", "2 B2", "2 D3", "2 G3", "2 B3", "2 G4"]);
// `^` at the end takes the chord of the next section, in its own key.
is("early at the end of a section", ['ChordVoicing(tones: power) |> Rhythm("a~~~~~.^b")', 'BassLine("1~~~~~.^1")', 'GuitarVoicing() |> GuitarStrum("D~~~~~.^D", spread: 0/1)'].map((m) => play(`${played("", 1, "C", m)}${after.replace(" A }", " }")}`).filter((x) => String(x).includes(" 3.5 ")).slice(0, 1).join()), ["E3 3.5 0.5", "E2 3.5 0.5", "E2 3.5 0.5"]);
if (process.argv.includes("--time")) for (const [name, own, written] of PAIRS) {
  const time = (macro: string) => { const s = piece(Array(16).fill(PROGRESSIONS[1]).join(" | "), 64, macro), times = Array.from({ length: 7 }, () => { const t = process.cpuUsage(); build(s); const u = process.cpuUsage(t); return (u.user + u.system) / 1000; }); return times.slice(2).sort((a, b) => a - b)[2].toFixed(0); };
  console.log(`| ${name} | ${time(own)} ms | ${time(written)} ms |`);
}

process.exitCode = failures ? 1 : 0;
