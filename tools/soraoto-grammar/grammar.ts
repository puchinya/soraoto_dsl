// Runs the formal grammar of the specification as it is written: counts every way to read a text and
// generates random texts, so that a rule with two readings shows up.
import { readFileSync, readdirSync } from "node:fs";

type Terminal = { kind: "terminal"; name: string; re: RegExp; adjacent: boolean };
type Literal = { kind: "literal"; name: string; re: RegExp; adjacent: boolean };
type Node =
  | Terminal | Literal
  | { kind: "rule"; name: string }
  | { kind: "choice" | "sequence"; parts: Node[] }
  | { kind: "optional" | "repeat"; part: Node };
export type Grammar = { rules: Record<string, Node>; samples: Record<string, string[]> };
export type Reading = { count: number; ambiguous: string; error: string };

const spec = (file: string) => readFileSync(new URL(`../../docs/specs/soraotoDSL/spec/${file}`, import.meta.url), "utf8");
const fenced = (text: string, tag: string) => {
  const found = [...text.matchAll(new RegExp("^```" + tag + "\\n([\\s\\S]*?)^```$", "gm"))];
  if (found.length !== 1) throw new Error(`expected one ${tag} block, found ${found.length}`);
  return found[0][1];
};

/** Lines `NAME = regex`. `{NAME}` inserts an earlier line; `NAME ~= regex` touches the previous token. */
function readTerminals(text: string) {
  const sources: Record<string, string> = {}, out: Record<string, { re: RegExp; adjacent: boolean }> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z_]+) (~?)= (.*)$/);
    if (!m) { if (line.trim()) throw new Error(`terminal line: ${line}`); continue; }
    sources[m[1]] = m[3].replace(/\{([A-Z_]+)\}/g, (_, n) => { if (!sources[n]) throw new Error(`terminal ${n}`); return `(?:${sources[n]})`; });
    out[m[1]] = { re: new RegExp(sources[m[1]], "uy"), adjacent: m[2] === "~" };
  }
  return out;
}

export function compile(ebnf: string, terminalText: string, samples: Record<string, string[]> = {}): Grammar {
  const terminals = readTerminals(terminalText), rules: Record<string, Node> = {};
  const tokens = ebnf.replace(/\(\*[\s\S]*?\*\)/g, "").match(/"[^"]*"|\w+|\S/g) ?? [];
  let i = 0;
  const choice = (): Node => { const parts = [sequence()]; while (tokens[i] === "|") { i++; parts.push(sequence()); } return parts.length > 1 ? { kind: "choice", parts } : parts[0]; };
  const sequence = (): Node => { const parts: Node[] = []; while (i < tokens.length && !"|;)]}".includes(tokens[i])) parts.push(single()); return parts.length === 1 ? parts[0] : { kind: "sequence", parts }; };
  const single = (): Node => {
    const t = tokens[i++];
    if (t === "~") { const next = single(); if (next.kind !== "literal" && next.kind !== "terminal") throw new Error("~ before a rule"); return { ...next, adjacent: true }; }
    if (t === "[" || t === "{" || t === "(") { const part = choice(); i++; return t === "(" ? part : { kind: t === "[" ? "optional" : "repeat", part }; }
    if (t[0] === '"') {
      const v = t.slice(1, -1), end = /\w$/.test(v) ? "(?![\\p{XID_Continue}])" : v === "|" ? "(?![>|])" : v === "-" ? "(?!>)" : v === "!" ? "(?!=)" : "";
      return { kind: "literal", name: v, re: new RegExp(v.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&") + end, "uy"), adjacent: false };
    }
    if (terminals[t]) return { kind: "terminal", name: t, ...terminals[t] };
    if (/^[A-Z_]+$/.test(t)) throw new Error(`unknown terminal ${t}`);
    return { kind: "rule", name: t };
  };
  while (i < tokens.length) { const name = tokens[i++]; i++; if (rules[name]) throw new Error(`rule ${name} twice`); rules[name] = choice(); i++; }
  const used = new Set<string>();
  const visit = (n: Node) => { if (n.kind === "rule") { used.add(n.name); if (!rules[n.name]) throw new Error(`unknown rule ${n.name}`); } else if ("parts" in n) n.parts.forEach(visit); else if ("part" in n) visit(n.part); };
  Object.values(rules).forEach(visit);
  for (const name of Object.keys(rules)) if (name !== "file" && !used.has(name)) throw new Error(`unused rule ${name}`);
  return { rules, samples };
}

export const songSource = () => ({ ebnf: fenced(spec("01-language.md"), "ebnf song"), terminals: fenced(spec("01-language.md"), "terminals") });
export const interfaceSource = () => fenced(spec("03-plugin-model.md"), "ebnf interface");
/** The language of screens. It adds terminals to those of songs. */
export const screenSource = () => ({ ebnf: fenced(spec("10-ui.md"), "ebnf ui"), terminals: fenced(spec("10-ui.md"), "terminals ui") });
/** The file of values that do not change the sound. It shares the records of songs. */
export const userSource = () => ({ ebnf: fenced(spec("11-plugin-ui.md"), "ebnf user") + songSource().ebnf.match(/^(?:record|data) =[\s\S]*?;$/gm)!.join("\n"), terminals: fenced(spec("11-plugin-ui.md"), "terminals user") });

const BLANK = /(?:\s+|\/\/[^\n]*)+/y;
/** End of the blanks and comments from `p`; block comments nest. */
function skipBlank(s: string, p: number): number {
  for (;;) {
    BLANK.lastIndex = p;
    if (BLANK.test(s)) p = BLANK.lastIndex;
    if (!s.startsWith("/*", p)) return p;
    let depth = 0, q = p;
    do {
      if (s.startsWith("/*", q)) { depth++; q += 2; } else if (s.startsWith("*/", q)) { depth--; q += 2; } else if (q++ >= s.length) return p;
    } while (depth);
    p = q;
  }
}

export function read(g: Grammar, s: string, start = "file"): Reading {
  const memo = new Map<string, Map<number, Map<number, number>>>(), several: [string, number, number][] = [], wanted = new Set<string>();
  let far = 0;
  const add = (m: Map<number, number>, end: number, n: number) => m.set(end, Math.min(1e6, (m.get(end) ?? 0) + n));
  const run = (n: Node, p: number): Map<number, number> => {
    switch (n.kind) {
      case "literal": case "terminal": {
        const q = n.adjacent ? p : skipBlank(s, p);
        n.re.lastIndex = q;
        if (n.re.test(s)) return new Map([[n.re.lastIndex, 1]]);
        if (q > far) { far = q; wanted.clear(); }
        if (q === far) wanted.add(n.name);
        return new Map();
      }
      case "rule": {
        let at = memo.get(n.name);
        if (!at) memo.set(n.name, (at = new Map()));
        let r = at.get(p);
        if (!r) { at.set(p, (r = run(g.rules[n.name], p))); for (const [end, c] of r) if (c > 1) several.push([n.name, p, end]); }
        return r;
      }
      case "choice": { const r = new Map<number, number>(); for (const part of n.parts) for (const [end, c] of run(part, p)) add(r, end, c); return r; }
      case "optional": { const r = new Map(run(n.part, p)); add(r, p, 1); return r; }
      case "sequence": {
        let now = new Map([[p, 1]]);
        for (const part of n.parts) { const next = new Map<number, number>(); for (const [q, c] of now) for (const [end, d] of run(part, q)) add(next, end, c * d); now = next; if (!now.size) break; }
        return now;
      }
      case "repeat": {
        const r = new Map([[p, 1]]), done = new Set<number>(), open = [p];
        while (open.length) {
          open.sort((a, b) => a - b);
          const q = open.shift()!;
          if (done.has(q)) continue;
          done.add(q);
          for (const [end, c] of run(n.part, q)) if (end > q) { add(r, end, c * r.get(q)!); open.push(end); }
        }
        return r;
      }
    }
  };
  let count = 0;
  for (const [end, c] of run({ kind: "rule", name: start }, 0)) if (skipBlank(s, end) === s.length) count += c;
  several.sort((a, b) => a[2] - a[1] - (b[2] - b[1]));
  const [rule, from, to] = several[0] ?? ["", 0, 0];
  return {
    count,
    ambiguous: rule && `${rule}: ${s.slice(from, to).trim()}`,
    error: count ? "" : `line ${s.slice(0, far).split("\n").length} at ${JSON.stringify(s.slice(far, far + 25))}, expected ${[...wanted].slice(0, 12).join(" ")}`,
  };
}

/** A random text of the grammar. `depth` bounds the nesting. */
export function generate(g: Grammar, start: string, random: () => number, depth: number): string {
  const pick = <T>(a: T[]) => a[Math.floor(random() * a.length)];
  const cost: Record<string, number> = Object.fromEntries(Object.keys(g.rules).map((k) => [k, 99]));
  const costOf = (n: Node): number => n.kind === "rule" ? cost[n.name] : n.kind === "choice" ? Math.min(...n.parts.map(costOf)) : n.kind === "sequence" ? Math.max(0, ...n.parts.map(costOf)) : 0;
  for (let i = 0; i < 40; i++) for (const k in g.rules) cost[k] = 1 + costOf(g.rules[k]);
  const go = (n: Node, d: number): string => {
    switch (n.kind) {
      case "literal": return (n.adjacent ? "\x01" : "") + n.name;
      case "terminal": { const s = g.samples[n.name]; if (!s) throw new Error(`no sample of ${n.name}`); return (n.adjacent ? "\x01" : "") + pick(s); }
      case "rule": return go(g.rules[n.name], d - 1);
      case "sequence": return n.parts.map((x) => go(x, d)).join(" ");
      case "choice": { const fit = n.parts.filter((x) => costOf(x) <= d); return go(fit.length ? pick(fit) : n.parts.reduce((a, b) => (costOf(b) < costOf(a) ? b : a)), d); }
      case "optional": return random() < 0.4 && costOf(n.part) <= d ? go(n.part, d) : "";
      case "repeat": { const out: string[] = []; while (out.length < 3 && random() < 0.55 && costOf(n.part) <= d) out.push(go(n.part, d)); return out.join(" "); }
    }
  };
  return go({ kind: "rule", name: start }, depth).replace(/\s*\x01/g, "").replace(/ +/g, " ").trim();
}

// Texts to read, also for the test of the compiler's parser --------------------------------------------------------

/** Spellings of each terminal for random texts. */
export const samples: Record<string, string[]> = {
  STRING: ['"a"', '"x | y"'], PLUGIN_ID: ["net.vendor.my-synth", "track", "1a"], NAME: ["Lead", "Room", "x", "f", "Swing", "map", "歌"], KEY_NAME: ["gain", "mode", "tuning", "key"], CLIP_KEY: ["gain", "stretch", "loop"], WORD: ["gain", "mode", "x", "key", "chord"],
  PATH: ["SoraotoSynth.ep_keys", "Lead", "close", "Drums.Kick"], CONTROL: ["sound.cutoff", "effects.EQ.band1_gain", "send.Hall"], TARGET: ["Lead.gain", "Lead.sound.cutoff"], LYRICS_OF: ["Vocal.lyrics"], LANE: ["Kick", "HatOpen", "x"], REF: ["$x", "$riff"],
  SIGNED: ["1", "-3db", "+2", "0.5", "50%"], NUMBER: ["1", "3db", "0.5", "50%"], FRACTION: ["1/8", "4/4", "1/8d"], INT: ["4"], BAR_RANGE: ["4", "3..4"], POSITION: ["2.3", "1.1+1/32"],
  KEY: ["A.major", "Bb.minor"], PITCH: ["c4", "bb3", "c-1"], PITCH_REL: ["c4", "f#", "bb", "d"], TONE: ["root2", "fifth", "bass"], CHORD: ["A", "F#m7", "N.C.", "E7/G#", "V/vi", "6m", "C6/9"],
  UNIT: ["@8", "@16(5:4)"], STRENGTH: ["!0.8", "!mf"], DURATION: [":2", ":1/3", ":1.5"], MARK: [">", "'"], TIMES: ["*2"], CELLS: ["x...", "X.gf", "x"], LEVEL_NAME: ["mf", "on"], EASE: ["ease_in"], COMPARE: ["==", "<"], FIELD: [".velocity"], ID: ["cutoff", "page", "x", "key", "label", "row"], TEXT: ["@title"], DATA_NUMBER: ["1", "-2.0", "1.5e-7"], PLACE: ["Lead.sound", "master.effects.Room"],
};

const root = new URL("../../", import.meta.url), chapters = new URL("docs/specs/soraotoDSL/spec/", root);
export const documents = [...readdirSync(chapters).map((f) => new URL(f, chapters)), ...["README.md", "docs/specs/soraotoDSL/soraotoDSL.md", "examples/soraotoDSL-example.md"].map((f) => new URL(f, root))];
/** Examples of the documents: ```soraoto [invalid] [rule]. An invalid block holds one mistake per line. */
export const exampleTexts = () => documents.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/^```soraoto( invalid)?(?: (\w+))?\n([\s\S]*?)^```$/gm)].flatMap((m) =>
  (m[1] ? m[3].split("\n").filter((l) => l.trim()) : [m[3]]).map((text) => ({ file: file.pathname.split("/").pop()!, rule: m[2] ?? "file", text, valid: !m[1] }))));

// Spellings that the examples do not show.
export const cases: [rule: string, valid: string[], invalid: string[]][] = [
  ["import", ['import plugin X from "a.wasm"', "import plugin X from net.vendor.my-synth", "import plugin X from app.track.from.2-b_c // d"], ["import net.vendor.synth", "import plugin X from .a", "import plugin X from a..b", "import plugin X from a.", "import plugin X from a. b", "import plugin X from ./a.wasm"]],
  ["kept", ["slots { }", 'slots { models { } takes { "a": "b" "c": "d" } }', "files { }"], ["slots { models }", 'slots { "a": "b" }', "slots models { }"]],
  ["audio", ['{ 1.1 "a" { gain: -2db warp { 0.6s: 1/4 1.2s: 1/2 } loop { repeat: 2 } } }', '{ 1.1 "a" { warp { } } }', '{ 1.1 "a" { warp: 1 } }'], ['{ 1.1 "a" { warp { 0.6s } } }']],
  ["pattern", [
    "{ c4:2{gate:0.8} e:2 | }", "{ @8 e4{technique: hammer} f5:2>!0.8{grace: e5}*2 bb4 b [c4 e g]:2*8 root2 fifth chord:2 | }", "{ voicing:close(c4) @4 chord:2 e:2 | }", "{ voicing: open(@8 | c4 | )*2 }", "{ voicing: $x(@8 | c4 | )*2 }", "{ voicing: c4..$x(c4 | )*2 }", "{ c4{ pitch_curve: curve { 0st -> 2st:3 ~ 1st } gate: 0.5 }*2 d{pitch_curve:$up} | }",
    "{ Kick:x... | }", "{ $groove Snare: ....X..g.r.f.... | %*3 | bar 4 { @16 Snare: xxxx.... ....xxxx | } }", "{ @8 c4/* a /* b */ c */ d // e\n | }",
  ], ["{ @8 c4 d", "{ Kick:2 | }", "{ gate:2 | }", "{ c4/* */:2 | }", "{ c4{ pitch_curve: curve { 0st | } } | }", "{ c4{ curve { 0st } } | }"]],
  ["chords", ["{ A | F#m7 | E7:3 E7/G# | N.C. | C7sus4 | C6/9 | CM7 | AmM7 | Bbmaj7 | Bb9 | C#dim7 | Cm7b5 | C7b9#9 | % | }", "{ 1:3 5 | 6m b7 | V/vi | bVII7 | }"], ["{ Hm7 | }", "{ Bb5 | }", "{ Cfoo | }", "{ Cmajmaj | }"]],
  ["section", ["section V 2 { Piano.sustain { 0 | @8 1:3 0:5 | } Lead.sound.filter_cutoff { 1.2khz -> 4.5khz ease_in | ~ | } Vocal.lyrics 2 { \"a\" } tempo { 126 -> 80 | } meter: 3/4 Lead.gain:-2db }"],
    ["section V 4 { Lead { tab { @8 6f0 | } } }", "section V 4 { Guitar { strum { d u } } }", "section { c4 | }"]],
  ["arrangement", ["arrangement { Verse Chorus*2 LastChorus(key: +2) Verse(lyrics: 2, key: -1) }"], ["arrangement { Verse*2.5 }"]],
  ["file", ["track Lead { gain: -2db modulate { sound.filter_cutoff: 500hz { lfo: sine rate: 1/8 } } duck { Drums.Kick: -6db { attack: 3ms } } send { Room: -13db pre } outputs { kick: KickBus tom: Kit } }", "track Lead { effects { EQ } modulate { effects.EQ.band1_gain: 2db { lfo: sine rate: 1/4 } } }", "render Main { format: wav } export midi { }", "let a1b = 1 / 8"],
    ["enum Kit { a b }", "project { tempo: 120 }", "pattern Beat() { c4 | }", "voicing C.barre = x35553", "component X { }", "Lead { c4 | }", "track Lead { modulate { master.gain: 2db { lfo: sine rate: 1/4 } } }"]],
  ["macro", ["macro M($n: Notes) -> Notes { let t = $n |> fold(0) |$s, $e, $i| { $s + 1 } return $n |> map |$e, $i| { match $e.articulation { staccato => { $e } _ if $t > 3 => { $e } _ => { $e with { velocity: 0.5 } } } } }"], ["macro M($n: Notes) -> Notes { $n }"]],
  ["expr", ["$x |> window(time: 1bar, align: bar)"], ["$x |> window(bar)", "bar", "$x |> f(a: bar + 1)", "$x |> f(a: loop)"]],
  ["block", ["{ $x }"], ["{ let a = $x - $y }"]],
];
