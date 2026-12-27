// Holds the reader of screens against the grammar of spec §69.2, and its checks against §69.3 to §69.10.
// node engine/ui/screen.test.ts [seed]
import { readFileSync } from "node:fs";
import { compile, documents, generate, read, samples, screenSource, songSource } from "../../tools/soraoto-grammar/grammar.ts";
import { MOST_NODES, parseScreen } from "./parser.ts";
import { type Profile, readScreen, STEPS } from "./screen.ts";

let failures = 0, seed = Number(process.argv[2] ?? 1);
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296, pick = <T>(a: T[]) => a[Math.floor(random() * a.length)];
const check = (label: string, ok: boolean, detail: unknown = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`); };

// The grammar -----------------------------------------------------------------------------------------------------

const { ebnf, terminals } = screenSource(), grammar = compile(ebnf, songSource().terminals + terminals, samples);
const differs = (text: string) => {
  const expected = read(grammar, text).count > 0, { file, diagnostics } = parseScreen(text);
  if (expected !== !!file) return `${expected ? "must be read" : "must be rejected"}: ${JSON.stringify(text.slice(0, 300))} ${diagnostics[0]?.message ?? ""}`;
  for (const d of diagnostics) if (!(d.from >= 0 && d.to >= d.from && d.to <= text.length)) return `place of ${d.message}`;
  return "";
};
const all = (label: string, texts: Iterable<string>) => { let n = 0; for (const t of texts) { n++; const d = differs(t); if (d) return check(label, false, d); } check(`${label} (${n})`, n > 0); };
const examples = documents.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/^```soraoto-ui( invalid)?\n([\s\S]*?)^```$/gm)].flatMap((m) => (m[1] ? m[2].split("\n").filter((l) => l.trim()) : [m[2]])));
all("examples of the documents", examples);
function* texts(n: number, longest: number) { for (let i = 0; i < n;) { const t = generate(grammar, "file", random, 7 + Math.floor(random() * 9)); if (t.length <= longest) { i++; yield random() < 0.3 ? t.replace(/ ?([{}()|,=[\]]) ?/g, "$1") : t; } } }
all("random texts", texts(3000, 1500));
const PIECES = ["{", "}", "(", ")", "[", "]", ":", ",", "$x", "@x", '"a"', "1", "..", ".", "==", "when", "else", "not", "and", "knob", "row", "true", '"', "/*", " ", "\n"];
all("random texts with one change", (function* () {
  for (const t of texts(6000, 500)) {
    const words = t.match(/\s+|\w+|[^\w\s]/g) ?? [], i = Math.floor(random() * words.length);
    if (random() < 0.35) words.splice(i, 1); else if (random() < 0.5) words.splice(i, 0, pick(PIECES)); else words.splice(i, 1, pick(PIECES));
    yield words.join("");
  }
})());

// The checks ------------------------------------------------------------------------------------------------------

const PARAMETERS = [["gain", "float"], ["bypass", "bool"], ["voice.style", "string"], ["voice.gain", "float"], ["mode", "enum"], ["count", "int"], ["key_shift", "int"], ["vibrato.depth", "float"], ["vibrato.rate", "float"], ["position", "float"], ["shape", "float"], ["secret", "float"], ["output.level", "float"], ...[1, 2, 3, 4].flatMap((n) => ["freq", "gain", "q", "type"].map((k) => [`band${n}_${k}`, "float"]))] as [string, "float"][];
const profile: Profile = {
  parameter: (path) => { const p = PARAMETERS.find(([n]) => n === path); return p && { path, type: p[1], ...((p[1] as string) === "enum" && { values: ["glide", "poly"] }), readOnly: path === "output.level", hidden: path === "secret" }; },
  queue: (n) => n === "scope", slot: (n) => n === "models", canvas: (n) => n === "wave_editor", preset: (n) => n === "Warm", picture: (p) => p === "logo.png",
  command: (n) => ({ list_voices: { parameters: ["files"], result: "choices" }, tune: { parameters: ["float", "string"], result: "none" }, record: { parameters: [], result: "file" }, credit: { parameters: [], result: "string" } } as const)[n],
};
const problems = (text: string) => readScreen(text, profile).diagnostics.map((d) => `${d.line}:${d.column} ${d.message}`);
for (const [i, t] of examples.filter((t) => t.includes("\n")).entries()) check(`example ${i + 1} fits its plugin`, !problems(t).length, problems(t));
const ui = (body: string) => `ui A { use plugin state page: [one, two] text { ja { hi: "やあ {n}" plain: "声" } en { plain: "Voice" } } style big { size: large width: 80 } ${body} }`;
for (const body of [
  'knob gain { style: big  label: false }', 'button { label: "x"  run: [set(mode, poly), set(gain, 0.5), reset(gain), show($page, two), import(models), save(models, record()), preset("Warm"), save_preset(), play(36), copy(credit()), tune(gain, "a")] }',
  "when mode == glide and (gain < 0.5 or not bypass) and $page != one and not empty(models) and view.width >= 480 { knob gain } else when running(tune) { progress tune }", 'repeat n in ["voice", "vibrato"] { label "{n} {{x}}" }', 'repeat n in 1..4 { knob "band{n}_gain" { label: "{n}" } }',
  "tabs $page { one { title: @plain  knob gain } two { } }", 'image "logo.png" { alt: "" }', 'link "Help" { to: "https://example.com/a" }', "presets { save: false }", 'knob gain { menu { item { label: "Zero"  run: set(gain, 0) } } }', "layer { aspect: 2  knob gain { x: -5  y: 10% }  button { label: \"x\"  look: spot  width: 20%  height: 10%  run: [show($page, two), play(0)] } }", 'repeat n in 36..38 { button { label: "{n}"  run: play("{n}") } }', 'column { width: 50%  background: "#ABCDEF" }',
]) check(`fits: ${body.slice(0, 70)}`, !problems(ui(body)).length, problems(ui(body)));
for (const [body, message] of [
  ["knob gian", /no gian/], ["knob gain { tempo: true }", /not a time/], ["knob secret", /hidden/], ["knob mode", /cannot show/], ["knob output.level", /only be read/], ["select voice.style", /needs options/], ["knob gain { colour: accent }", /no setting colour, did you mean color/], ["knob gain { min: 0 }", /no setting min/],
  ["knob gain { size: huge }", /one of small/], ["knob gain { width: 1  width: 2 }", /another width/], ["knob gain { style: small }", /no such style/], ["label @missing", /no text missing/], ['label "{m}"', /no repeat with m/], ['label "a } b"', /Write }}/], ["when gain { }", /not on or off/], ["when mode < glide { }", /no size/], ["when mode == other { }", /never this/],
  ["when $page == three { }", /one of one, two/], ["when full(models) { }", /no condition full/], ["tabs $page { one { } }", /needs a page for two/], ["tabs $side { }", /no state side/], ['image "../a.png" { alt: "" }', /beside the screen/], ['image "logo.png"', /needs alt/], ['image "other.png" { alt: "" }', /no picture/],
  ['link "x" { to: "http://a.b" }', /https/], ['link "x" { to: "javascript:alert(1)" }', /https/], ['button { label: "x"  run: launch() }', /no command launch/], ['button { label: "x"  run: play(128) }', /from 0 to 127/], ['button { label: "x"  run: play(1.5) }', /from 0 to 127/], ['button { label: "x"  run: play() }', /takes 1 arguments/], ['button { label: "x"  look: round  run: play(1) }', /one of plain/], ["layer { aspect: 0 }", /a number/], ['button { label: "x"  run: tune(1) }', /takes 2 arguments/], ['button { label: "x"  run: tune("a", "b") }', /needs float/], ['button { label: "x"  run: set(output.level, 1) }', /only be read/],
  ['button { label: "x"  run: save(models, tune(1, "a")) }', /does not give a file/], ['button { label: "x"  run: copy(record()) }', /does not give a text/], ['button { label: "x"  run: copy("a") }', /needs a command/], ["band { frequency: gain }", /belongs in filter_curve/], ["filter_curve { knob gain }", /does not belong/], ["select voice.style { options: record() }", /gives choices/], ["repeat n in 1..99999 { knob gain }", /at most 2000 parts/], [`${"row { ".repeat(40)}${"}".repeat(40)}`, /32 levels/],
] as [string, RegExp][]) { const p = problems(ui(body)); check(`mistake: ${body.slice(0, 60)}`, p.length === 1 && message.test(p[0]), p); }
check("a screen says what it uses", /needs one use/.test(problems("ui A { }")[0]) && /can use plugin/.test(problems("ui A { use song }")[0]));
check("texts come in every language", JSON.stringify(readScreen(ui("label @plain"), profile).screen?.parts[0]) === '{"kind":"part","name":"label","targets":[],"settings":{"text":{"ja":"声","en":"Voice"}},"children":[]}', readScreen(ui("label @plain"), profile));
check("own settings win over a style", JSON.stringify((readScreen(ui("knob gain { style: big  width: 10 }"), profile).screen?.parts[0] as any).settings) === '{"size":"large","width":10}', readScreen(ui("knob gain { style: big  width: 10 }"), profile));
{
  const text = readFileSync(new URL("../../docs/specs/soraotoDSL/spec/10-ui.md", import.meta.url), "utf8"), named = [...text.matchAll(/^\| `(\w+)\(/gm)].map((m) => m[1]);
  check("the actions are those of the specification", JSON.stringify([...new Set(named)].sort()) === JSON.stringify([...STEPS].sort()), named);
  check("a repeat that is too long is quick", MOST_NODES === 2000 && problems(ui("repeat a in 1..2000 { repeat b in 1..2000 { knob gain } }")).length === 1);
}
console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
