// Checks the formal grammar of the specification and every example marked with it. No dependency; run with Node 24 or later.
import { readFileSync, readdirSync } from "node:fs";
import { compile, generate, interfaceSource, read, songSource, type Grammar } from "./grammar.ts";

const root = new URL("../../", import.meta.url), seed0 = Number(process.argv[2] ?? 1);
let failures = 0, seed = seed0;
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const check = (ok: boolean, label: string, detail: string, quiet = false) => { if (!ok) failures++; if (!ok || !quiet) console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `: ${detail}`}`); };
const one = (text: string, rule: string, valid: boolean, label: string, g = song) => {
  const r = read(g, text, rule);
  check(valid ? r.count === 1 : r.count === 0, `${label} ${JSON.stringify(text.slice(0, 80))}`, valid ? r.error || `${r.count} readings, ${r.ambiguous}` : "must be rejected", true);
};

const samples: Record<string, string[]> = {
  STRING: ['"a"', '"x | y"'], NAME: ["Lead", "Room", "x", "f", "Swing", "map", "歌"], KEY_NAME: ["gain", "mode", "tuning", "key"], WORD: ["gain", "mode", "x", "key", "chord"],
  PATH: ["SuperSynth.ep_keys", "Lead", "close", "Drums.Kick"], TARGET: ["Lead.gain", "Lead.sound.cutoff"], LYRICS_OF: ["Vocal.lyrics"], LANE: ["Kick", "HatOpen", "x"], REF: ["$x", "$riff"],
  SIGNED: ["1", "-3db", "+2", "0.5", "50%"], NUMBER: ["1", "3db", "0.5", "50%"], FRACTION: ["1/8", "4/4", "1/8d"], INT: ["4"], BAR_RANGE: ["4", "3..4"], POSITION: ["2.3", "1.1+1/32"],
  KEY: ["A.major", "Bb.minor"], PITCH: ["c4", "bb3", "c-1"], PITCH_REL: ["c4", "f#", "bb", "d"], TONE: ["root2", "fifth", "bass"], CHORD: ["A", "F#m7", "N.C.", "E7/G#", "V/vi", "6m", "C6/9"],
  UNIT: ["@8", "@16(5:4)"], STRENGTH: ["!0.8", "!mf"], DURATION: [":2", ":1/3", ":1.5"], MARK: [">", "'"], TIMES: ["*2"], CELLS: ["x...", "X.gf", "x"], LEVEL_NAME: ["mf", "on"], EASE: ["ease_in"], COMPARE: ["==", "<"], FIELD: [".velocity"],
};
const { ebnf, terminals } = songSource(), song = compile(ebnf, terminals, samples), plugin = compile(interfaceSource(), terminals, samples);

// Examples of the specification: ```soraoto [invalid] [rule]
let examples = 0;
const spec = new URL("docs/specs/soraotoDSL/spec/", root), files = readdirSync(spec).map((f) => new URL(f, spec));
for (const file of files) for (const m of readFileSync(file, "utf8").matchAll(/^```soraoto( invalid)?(?: (\w+))?\n([\s\S]*?)^```$/gm)) {
  // An invalid block holds one mistake per line.
  for (const text of m[1] ? m[3].split("\n").filter((l) => l.trim()) : [m[3]]) { examples++; one(text, m[2] ?? "file", !m[1], file.pathname.split("/").pop()!); }
}
for (const file of files) for (const m of readFileSync(file, "utf8").matchAll(/^```soraoto-interface\n([\s\S]*?)^```$/gm)) { examples++; one(m[1], "file", true, "interface", plugin); }
for (const s of ["plugin interface D { } track Lead { }", "let x = 1 plugin interface D { }", "enum Kit { } plugin interface D { }", "plugin interface D { parameter kit { id: 1 } }"]) one(s, "file", false, "interface", plugin);
check(examples > 0, `${examples} examples of the specification`, "none found");

// Spellings that the examples do not show.
const cases: [rule: string, valid: string[], invalid: string[]][] = [
  ["pattern", [
    "{ c4:2{gate:0.8} e:2 | }", "{ @8 e4{technique: hammer} f5:2>!0.8{grace: e5}*2 bb4 b [c4 e g]:2*8 root2 fifth chord:2 | }", "{ voicing:close(c4) @4 chord:2 e:2 | }",
    "{ Kick:x... | }", "{ $groove Snare: ....X..g.r.f.... | %*3 | bar 4 { @16 Snare: xxxx.... ....xxxx | } }", "{ @8 c4/* a /* b */ c */ d // e\n | }",
  ], ["{ @8 c4 d", "{ Kick:2 | }", "{ gate:2 | }", "{ c4/* */:2 | }"]],
  ["chords", ["{ A | F#m7 | E7:3 E7/G# | N.C. | C7sus4 | C6/9 | CM7 | AmM7 | Bbmaj7 | Bb9 | C#dim7 | Cm7b5 | C7b9#9 | % | }", "{ 1:3 5 | 6m b7 | V/vi | bVII7 | }"], ["{ Hm7 | }", "{ Bb5 | }", "{ Cfoo | }", "{ Cmajmaj | }"]],
  ["section", ["section V 2 { Piano.sustain { 0 | @8 1:3 0:5 | } Lead.sound.filter_cutoff { 1.2khz -> 4.5khz ease_in | ~ | } Vocal.lyrics 2 { \"a\" } tempo { 126 -> 80 | } meter: 3/4 Lead.gain:-2db }"],
    ["section V 4 { Lead { tab { @8 6f0 | } } }", "section V 4 { Guitar { strum { d u } } }", "section { c4 | }"]],
  ["arrangement", ["arrangement { Verse Chorus*2 LastChorus(key: +2) Verse(lyrics: 2, key: -1) }"], ["arrangement { Verse*2.5 }"]],
  ["file", ["track Lead { gain: -2db modulate { sound.filter_cutoff: 500hz { lfo: sine rate: 1/8 } } duck { Drums.Kick: -6db { attack: 3ms } } send { Room: -13db pre } }", "render Main { format: wav } export midi { }", "let a1b = 1 / 8"],
    ["enum Kit { a b }", "project { tempo: 120 }", "pattern Beat() { c4 | }", "voicing C.barre = x35553", "component X { }", "Lead { c4 | }"]],
  ["macro", ["macro M($n: Notes) -> Notes { let t = $n |> fold(0) |$s, $e, $i| { $s + 1 } return $n |> map |$e, $i| { match $e.articulation { staccato => { $e } _ if $t > 3 => { $e } _ => { $e with { velocity: 0.5 } } } } }"], ["macro M($n: Notes) -> Notes { $n }"]],
  ["block", ["{ $x }"], ["{ let a = $x - $y }"]],
];
for (const [rule, valid, invalid] of cases) { for (const s of valid) one(s, rule, true, rule); for (const s of invalid) one(s, rule, false, rule); }
check(true, "further spellings", "");

const songs = new URL("songs/", import.meta.url);
for (const f of readdirSync(songs)) { const r = read(song, readFileSync(new URL(f, songs), "utf8")); check(r.count === 1, f, r.error || r.ambiguous); }

/** The first text with two readings among `n` random ones, with and without the blanks that no rule needs. */
function ambiguity(g: Grammar, starts: string[], n: number): { text: string; unreadable: string } {
  let unreadable = "";
  for (let i = 0; i < n; i++) {
    const start = starts[i % starts.length], spaced = generate(g, start, random, 7 + (i % 10));
    if (spaced.length > 1500) continue;
    const r = read(g, spaced, start), tight = read(g, spaced.replace(/ ?([{}()|,=[\]]) ?/g, "$1"), start);
    if (!r.count) unreadable ||= `${start} ${spaced.slice(0, 200)} — ${r.error}`;
    if (r.count > 1 || tight.count > 1) return { text: r.ambiguous || tight.ambiguous, unreadable };
  }
  return { text: "", unreadable };
}
const starts = ["file", "section", "pattern", "let", "track", "macro", "expr", "curve", "chords", "group", "lyrics"];
const found = ambiguity(song, starts, 11000);
check(!found.text, "random texts have one reading", found.text);
check(!found.unreadable, "random texts can be read", found.unreadable);

const other = ambiguity(plugin, ["file"], 4000);
check(!other.text && !other.unreadable, "random plugin interfaces have one reading", other.text || other.unreadable);

// The search must find the second reading of grammars that are ambiguous on purpose.
for (const [label, from, to] of [
  ["a first bar that starts with a unit", 'first_bar = ( again | first_run ) "|"', 'first_bar = ( again | run ) "|"'],
  ["a closure without braces", '"|" REF { "," REF } "|" block', '"|" REF { "," REF } "|" ( block | expr )'],
  ["notes among drum lanes", "{ lane | common }", "{ lane | common | repeat }"],
  ["a fragment that needs no bar line", 'bar = ( again | run ) "|"', 'bar = ( again | run ) "|" | ref'],
  ["a block without return", '( expr | local { local } "return" expr )', "{ local } expr"],
]) {
  const caught = ebnf.includes(from) && ambiguity(compile(ebnf.replace(from, () => to), terminals, samples), ["pattern", "macro", "expr", "let"], 8000).text;
  check(!!caught, `control: ${label}`, "not caught");
}
console.log(failures ? `${failures} failed` : `all passed, seed ${seed0}`);
process.exitCode = failures ? 1 : 0;
