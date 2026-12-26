// Checks the formal grammar of the specification and every example marked with it. No dependency; run with Node 24 or later.
import { readFileSync, readdirSync } from "node:fs";
import { cases, compile, documents, exampleTexts, generate, interfaceSource, read, samples, screenSource, songSource, userSource, type Grammar } from "./grammar.ts";

const seed0 = Number(process.argv[2] ?? 1);
let failures = 0, seed = seed0;
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const check = (ok: boolean, label: string, detail: string, quiet = false) => { if (!ok) failures++; if (!ok || !quiet) console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `: ${detail}`}`); };
const one = (text: string, rule: string, valid: boolean, label: string, g = song) => {
  const r = read(g, text, rule);
  check(valid ? r.count === 1 : r.count === 0, `${label} ${JSON.stringify(text.slice(0, 80))}`, valid ? r.error || `${r.count} readings, ${r.ambiguous}` : "must be rejected", true);
};

const { ebnf, terminals } = songSource(), song = compile(ebnf, terminals, samples), plugin = compile(interfaceSource(), terminals, samples), ui = screenSource(), screen = compile(ui.ebnf, terminals + ui.terminals, samples), own = userSource(), user = compile(own.ebnf, terminals + own.terminals, samples), others: Record<string, Grammar> = { interface: plugin, ui: screen, user };

let examples = 0;
for (const { file, rule, text, valid } of exampleTexts()) { examples++; one(text, rule, valid, file); }
for (const file of documents) for (const m of readFileSync(file, "utf8").matchAll(/^```soraoto-(interface|ui|user)( invalid)?\n([\s\S]*?)^```$/gm))
  for (const text of m[2] ? m[3].split("\n").filter((l) => l.trim()) : [m[3]]) { examples++; one(text, "file", !m[2], m[1], others[m[1]]); }
check(examples > 0, `${examples} examples of the documents`, "none found");

for (const [rule, valid, invalid] of cases) { for (const s of valid) one(s, rule, true, rule); for (const s of invalid) one(s, rule, false, rule); }
check(true, "further spellings", "");

const songs = new URL("../../web-player/public/songs/", import.meta.url);
for (const f of readdirSync(songs).filter((f) => f.endsWith(".soraoto"))) { const r = read(song, readFileSync(new URL(f, songs), "utf8")); check(r.count === 1, f, r.error || r.ambiguous); }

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
  const caught = ebnf.includes(from) && ambiguity(compile(ebnf.replace(from, () => to), terminals, samples), ["pattern", "macro", "expr", "let"], 40000).text;
  check(!!caught, `control: ${label}`, "not caught");
}
for (const [name, g, starts, n] of [["screens", screen, ["file", "node", "condition"], 6000], ["user files", user, ["file"], 2000]] as const) {
  const r = ambiguity(g, [...starts], n);
  check(!r.text && !r.unreadable, `random ${name} have one reading`, r.text || r.unreadable);
}
console.log(failures ? `${failures} failed` : `all passed, seed ${seed0}`);
process.exitCode = failures ? 1 : 0;
