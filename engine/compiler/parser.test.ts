// Holds the parser against the formal grammar of the specification: both must accept and reject the same texts.
// node engine/compiler/parser.test.ts [seed]
import { readFileSync, readdirSync } from "node:fs";
import { cases, compile, exampleTexts, generate, read, samples, songSource } from "../../tools/soraoto-grammar/grammar.ts";
import { CODES, nearest } from "./diagnostics.ts";
import { TERMINALS } from "./lexer.ts";
import { parse } from "./parser.ts";

let failures = 0, seed = Number(process.argv[2] ?? 1);
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296, pick = <T>(a: T[] | string) => a[Math.floor(random() * a.length)] as T;
const check = (label: string, ok: boolean, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `: ${detail}`}`); };
const { ebnf, terminals } = songSource(), grammar = compile(ebnf, terminals, samples);

check("tokens are those of the specification", TERMINALS === terminals);

/** The rule inside a whole song. */
const WRAP: Record<string, (s: string) => string> = { import: (s) => s,
  audio: (s) => `section A 4 { V { audio ${s} } }`,
  kept: (s) => `track Lead { sound: Synth {\n${s}\n} }`,
  file: (s) => s, section: (s) => s, let: (s) => s, track: (s) => s, macro: (s) => s, group: (s) => s, arrangement: (s) => s, pattern: (s) => `let x = ${s}`, chords: (s) => `let x = chords ${s}`,
  curve: (s) => `let x = curve ${s}`, lyrics: (s) => `let x = lyrics ${s}`, expr: (s) => `let x = (${s}\n)`, block: (s) => `let x = $a |> f |$b| ${s}`,
};
const walk = (node: any, visit: (n: any, parent: any) => void, parent: any = null) => {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit, parent));
  if (!node || typeof node !== "object") return;
  if ("from" in node) { visit(node, parent); parent = node; }
  for (const k in node) walk(node[k], visit, parent);
};
/** What must hold for every text: nodes lie inside their parents and in order, words are as written, messages have places. */
function sound(text: string): string {
  const { file, diagnostics } = parse(text), last = new Map<any, number>();
  let wrong = "";
  walk(file, (n, parent) => {
    if (!(n.from >= 0 && n.to >= n.from && n.to <= text.length)) wrong ||= `range of ${n.kind}`;
    if (parent && !(n.from >= parent.from && n.to <= parent.to)) wrong ||= `${n.kind} ${n.from}..${n.to} outside ${parent.kind} ${parent.from}..${parent.to}`;
    if (n.from < (last.get(parent) ?? 0)) wrong ||= `${n.kind} overlaps the one before`;
    last.set(parent, n.to);
    if (typeof n.text === "string" && !["words"].includes(parent?.kind) && !text.slice(n.from, n.to).includes(n.text)) wrong ||= `text of ${n.kind}`;
  });
  for (const d of diagnostics) if (!(d.from >= 0 && d.to >= d.from && d.to <= text.length && d.line >= 1 && d.column >= 1)) wrong ||= `place of ${d.message}`;
  return wrong;
}
const problems = (text: string) => parse(text).diagnostics.map((d) => `${d.line}:${d.column} ${d.message}`);
/** The difference to the grammar, or "". */
function differs(text: string): string {
  const expected = read(grammar, text).count > 0, found = problems(text);
  if (expected !== !found.length) return `${expected ? "must be read" : "must be rejected"}: ${JSON.stringify(text.slice(0, 260))} ${found[0] ?? read(grammar, text).error}`;
  const wrong = sound(text);
  return wrong && `${wrong}: ${JSON.stringify(text.slice(0, 260))}`;
}
const all = (label: string, texts: Iterable<string>) => { let n = 0; for (const t of texts) { n++; const d = differs(t); if (d) return check(label, false, d); } check(`${label} (${n})`, n > 0, "none"); };

const examples = exampleTexts().map(({ rule, text }) => WRAP[rule](text)), spellings = cases.flatMap(([rule, valid, invalid]) => [...valid, ...invalid].map(WRAP[rule]));
const folder = new URL("../../web-player/public/songs/", import.meta.url), songs = readdirSync(folder).filter((f) => f.endsWith(".soraoto")).map((f) => readFileSync(new URL(f, folder), "utf8"));
all("examples of the documents", examples);
all("further spellings", spellings);
all("songs", songs);

const starts = Object.keys(WRAP).filter((r) => !["block", "arrangement"].includes(r));
function* texts(n: number, longest: number) {
  for (let i = 0; i < n;) {
    const rule = pick<string>(starts), text = generate(grammar, rule, random, 6 + Math.floor(random() * 9));
    if (text.length <= longest) { i++; yield WRAP[rule](random() < 0.3 ? text.replace(/ ?([{}()|,=[\]]) ?/g, "$1") : text); }
  }
}
all("random texts", texts(5000, 1500));

const PIECES = ["{", "}", "(", ")", "[", "]", "|", "%", ":", ":2", "*2", "=", "->", "|>", "$x", "c4", "e", "x...", "_", "~", "Lead", "Kick", "@8", "!0.5", "loop", "bar", "let", "with", "return", '"', "/*", "//", " ", "\n", "1", "1/8", "..", ".", "-", "A", "N.C.", "pre", "root2", ">", "'", ","];
/** One change: a word or a character taken out, doubled or put in. */
function broken(text: string) {
  const words = text.match(/\s+|\w+|[^\w\s]/g) ?? [], i = Math.floor(random() * words.length);
  if (random() < 0.35) words.splice(i, 1); else if (random() < 0.3) words.splice(i, 0, words[i]); else if (random() < 0.5) words.splice(i, 1, pick(PIECES)); else words.splice(i, 0, pick(PIECES));
  return words.join("");
}
const short = [...examples, ...spellings].filter((t) => t.length < 900);
all("random texts with one change", (function* () { for (const t of texts(9000, 500)) yield broken(t); })());
all("examples with one change", (function* () { for (let i = 0; i < 6000; i++) yield broken(pick<string>(short)); })());

// Mistakes stay where they are.
const one = (label: string, text: string, message: RegExp, more: (file: any) => boolean = () => true) => {
  const { file, diagnostics } = parse(text), found = diagnostics.map((d) => `${d.line}:${d.column} ${d.code} ${d.message}`);
  check(label, found.length === 1 && message.test(found[0]) && more(file), JSON.stringify(found));
};
const parts = (f: any) => f.items.at(-1).items, bars = (part: any) => part.value.items.filter((b: any) => b.kind === "bar").map((b: any) => (b.bad ? "bad" : b.items.length));
one("a mistake in a bar", "section V 3 { Lead { @4 c4 d | c4 h | g4 f | }\n Bass { c2 | } }", /^1:35 .*h does not fit/, (f) => bars(parts(f)[0]).join() === "2,bad,2" && bars(parts(f)[1]).join() === "1");
one("a mistake in a setting", "track A { gain: = pan: 0.1 effects { EQ } }", /^1:17/, (f) => f.items[0].items.map((i: any) => i.kind).join() === "bad,setting,effects");
one("a mistake in an effect", "track A { effects { Gain { gain: ] mix: 1 } EQ } pan: 0 }", /^1:34/, (f) => f.items[0].items[0].items.length === 2 && f.items[0].items[1].name.text === "pan");
one("a mistake in a lane", "section V 2 { Drums { @16 Kick: x..q | x... | Snare: x... | } }", /1:36/, (f) => bars({ value: parts(f)[0].value.items[1] && { items: parts(f)[0].value.items[1].bars } }).join() === "bad,1");
one("a missing }", "track A { gain: 1\ntrack B { gain: 2 }\n", /^1:9 .*has no }/, (f) => f.items.length === 2 && f.items[1].name.text === "B");
one("a missing } in a part", "section V 2 {\n  Lead { c4 | \nsection W 2 { Lead { c4 | } }", /^2:8 .*has no }/, (f) => f.items.length === 2 && bars(parts(f)[0]).join() === "1");
one("an unknown word at the top", "foo Bar { c4 | }\ntrack A { }", /^1:1 .*foo does not fit/, (f) => f.items.length === 2);
one("a comment without an end", "track A { }\n/* rest", /^2:1 SORAOTO-LEX-0001/);
one("a text without an end", 'title: "a\ntrack A { }', /^1:8 SORAOTO-LEX-0002/, (f) => f.items.length === 2);
one("a character that does not exist", 'title: "\\u{D800}"', /SORAOTO-LEX-0002/);
one("a word kept for later", "section V 1 { Lead { tab { @8 6f0 | } } }", /SORAOTO-PARSE-0003 tab/);
one("a blank before a duration", "section V 1 { Lead { c4 :2 | } }", /without a blank/);
one("an endless nesting", `let x = ${"(".repeat(5000)}`, /SORAOTO-LIMIT-0002/);
one("a huge number", "section V 99999999999999999999 { }", /SORAOTO-LIMIT-0001/);
check("a byte order mark", !problems("\ufefftitle: \"a\"").length && problems("title: \ufeff\"a\"").length > 0);
check("\\u{…} and other escapes", (parse('title: "\\u{6b4c}\\n\\"\\\\"').file.items[0] as any).value.value === '歌\n"\\');
check("similar names", nearest("Snre", ["Kick", "Snare"]) === "Snare" && nearest("filter_cutof", ["filter_cutoff", "gain"]) === "filter_cutoff" && nearest("Lead", ["Drums"]) === undefined);
check("every code is used once", new Set(Object.values(CODES)).size === Object.keys(CODES).length);

// A broken text must not freeze the editor.
const hostile = { parentheses: "(".repeat(50000), braces: `section V 1 {${"{".repeat(50000)}`, quotes: '"'.repeat(50000), comments: "/*".repeat(50000), bars: `let x = {${"c4 h | ".repeat(20000)}}`, repeats: `let x = {${"( c4 | ".repeat(20000)}`, names: `let x = {${"voicing: a(".repeat(5000)}` };
for (const [name, text] of Object.entries(hostile)) { const start = performance.now(), found = parse(text).diagnostics.length, ms = performance.now() - start; check(`a long broken text of ${name}`, found > 0 && ms < 2000, `${found} messages, ${ms} ms`); }

const big = songs.map((s) => { let best = Infinity; for (let i = 0; i < 8; i++) { const t = performance.now(); parse(s); best = Math.min(best, performance.now() - t); } return [s.length, best]; }).sort((a, b) => b[1] - a[1])[0];
check(`the slowest song takes ${big[1].toFixed(1)} ms for ${big[0]} characters`, big[1] < 100);
process.exitCode = failures ? 1 : 0;
