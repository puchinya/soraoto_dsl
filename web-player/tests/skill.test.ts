// The skill about Soraoto DSL: every example compiles, and every answer is short enough for an agent.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { catalog, compileSong } from "../scripts/songs.ts";
import { STYLES, TOPICS } from "../src/core/agent.ts";
import { STANDARD } from "../../engine/compiler/library.ts";
import { OPERATORS } from "../../engine/compiler/macros.ts";
import { macrosOf, operatorsOf } from "../src/core/macros.ts";
import { macros } from "./renders.ts";
import { LIMIT } from "../src/core/answers.ts";

const folder = new URL("../public/skills/soraoto-dsl/", import.meta.url), read = (file: string) => readFileSync(new URL(file, folder), "utf8");
const files = ["SKILL.md", ...readdirSync(new URL("references/", folder)).map((f) => `references/${f}`)];

test("the topics are the files, and the overview names them all", () => {
  assert.deepEqual(files.slice(1).map((f) => f.slice(11, -3)).sort(), TOPICS.slice(1).sort());
  for (const topic of TOPICS.slice(1)) if (!STYLES.includes(topic as never)) assert.match(read("SKILL.md"), new RegExp(`^- \`${topic}\`:`, "m"));
  for (const file of ["SKILL.md", "references/compose.md"]) assert(read(file).includes(`\`${STYLES.join(" ")}\``), file);
});
for (const file of files) test(`${file}: short, and its examples have no mistake`, async () => {
  const text = read(file);
  assert(text.length <= LIMIT, `${text.length} characters`);
  const blocks = [...text.matchAll(/^```soraoto ?(\w*)\n([^]*?)^```$/gm)];
  assert(blocks.length || file.endsWith("mistakes.md"));
  for (const [, kind, body] of blocks) {
    const section = kind === "pattern" ? `section A${/free/.test(body) ? " 2" : ""} { Lead ${body.trim()} }` : kind === "drums" ? `section A { Drums ${body.trim()} }` : body;
    const parts = new Set([...section.matchAll(/(?:^|[{\s])([A-Z]\w*)(?:\.[\w.]+)?\s*(?=[{=]|\.)/g)].map((m) => m[1]).filter((n) => /^(Lead|Keys|Bass|Arp|Drums)$/.test(n)));
    const song = kind ? `key: C.major\n${[...parts].map((n) => `track ${n} { sound: ${n === "Drums" ? "SoraotoDrums.pop" : "SoraotoSynth.mono_lead"} }`).join("\n")}\n${section}` : /^section/m.test(body) ? body : `${body}\nsection A 1 { }`;
    const made = await compileSong(song);
    assert.deepEqual(made.diagnostics.map((d) => `${d.line}:${d.column} ${d.message}`), [], song);
  }
});
test("the words of the skill are shown as people write them and sung as they sound", async () => {
  const body = /^```soraoto\n([^]*?)^```$/m.exec(read("references/lyrics.md"))![1], words = (await compileSong(body)).song.tracks[0].events.map((e) => e.lyric!);
  assert.equal(words.map((w) => w.surface).join(""), "今日は晴れ"); assert.deepEqual(words.map((w) => w.reading), ["きょ", "う", "わ", "は", "れ"]);
  // Kanji, digits and foreign words take a reading, each on as many notes as it has.
  const more = (await compileSong(body.replace(/"今日.*"/, '"7{な}{な} love{ら}{ぶ} へ{え}"'))); assert.deepEqual(more.diagnostics, []);
  assert.deepEqual(more.song.tracks[0].events.map((e) => [e.lyric!.surface, e.lyric!.reading]), [["7", "な"], ["", "な"], ["love", "ら"], ["", "ぶ"], ["へ", "え"]]);
});
test("the effects and presets that the skill names exist", () => {
  for (const [, name, preset] of read("references/effects.md").matchAll(/\b([A-Z]\w+)\.([a-z]\w*)/g)) assert(catalog[name].presets[preset], `${name}.${preset}`);
});
test("the lanes and the names of the skill are those of the player", async () => {
  const lanes = /^- Lanes of SoraotoDrums: (.*)\.$/m.exec(read("references/drums.md"))![1].split(" ");
  assert.deepEqual((await compileSong(`track D { sound: SoraotoDrums.pop }\nsection A 1 { D { ${lanes.map((l) => `${l}: x... x... x... x... |`).join("\n")} } }`)).diagnostics, []);
  for (const [, name] of [...files.map(read).join("\n").matchAll(/\bSoraotoSynth\.(\w+)/g)]) assert(catalog.SoraotoSynth.presets[name], name);
});
test("what the skill says is not there gives an error, and what it says is wrong is wrong", async () => {
  const text = read("references/mistakes.md"), song = (more: string) => compileSong(`key: C.major\ntrack Lead { sound: SoraotoSynth.mono_lead }\n${more}`), wrong = async (more: string) => (await song(more)).diagnostics.filter((d) => d.severity === "error").length > 0;
  assert.match(text, /^Not in this player: `component`, `tab`, `strum`, and `modulate` for `gain` or `pan`\./m);
  for (const word of ["component", "tab", "strum"]) assert(await wrong(`${word} X { }\nsection A 1 { Lead { c4:4 | } }`), word);
  const by = (source: string) => compileSong(`track Lead { sound: SoraotoSynth.mono_lead  modulate { sound.filter_cutoff: ${source} } }\nsection A 1 { Lead { c4:4 | } }`);
  assert((await by("envelope { amount: 1khz }")).diagnostics.length);
  for (const key of ["gain: 1db", "pan: 0.5"]) assert(await wrong(`track T { sound: SoraotoSynth.mono_lead  modulate { ${key} { lfo: sine  rate: 1/4 } } }\nsection A 1 { T { c4:4 | } }`), key);
  for (const [, source] of read("references/automation.md").matchAll(/`modulate \{ sound\.filter_cutoff: (.*?) \}`/g)) assert.deepEqual((await by(source)).diagnostics, [], source);
  // Audio files are a matter of the song, not of the language: the only thing wrong here is that the file is not there.
  assert.match((await song('section A 1 { Lead { audio { 1.1 "audio/take.wv" } } }')).diagnostics[0].message, /has a sound:/);
  assert.match((await song('track Take { } section A 1 { Take { audio { 1.1 "audio/take.wv" } } }')).diagnostics[0].message, /take\.wv/);
  // The rows of the table that are parts of a track.
  const rows = [...text.replaceAll("\\|", "¦").matchAll(/^\| `(\{[^`]*\}|¦[^`]*¦)`[^|]*\| `(\{[^`]*\}|¦[^`]*¦)`/gm)].map((m) => m.slice(1).map((c) => c.replaceAll("¦", "|")));
  assert.equal(rows.length, 2);
  for (const [bad, good] of rows) { const part = (c: string) => `section A 2 { Lead ${c.startsWith("{") ? c : `{ @4 c4:4 ${c.replace(/ \|$/, " c5 |")} }`} }`; assert(await wrong(part(bad)) || (await song(part(bad))).diagnostics.length, bad); assert(!await wrong(part(good)), good); }
});
test("each macro is told of in full, as the compiler takes it", async () => {
  const pages = await macros(), all = macrosOf(pages), operators = operatorsOf(pages);
  assert.deepEqual(all.map((m) => m.name), Object.keys(STANDARD)); assert.deepEqual(operators.map((o) => o.name), Object.keys(OPERATORS));
  for (const m of all) {
    assert(m.about && m.example.includes(`${m.name}(`), m.name);
    for (const a of m.arguments) assert(a.about && !/^[A-Z]\w+$/.test(a.type), `${m.name}.${a.name}: ${a.type}`);
    // Every default is what it says: writing it changes nothing.
    const call = (args: string) => { const from = m.from === "chords" ? "chords" : "Src", before = m.name === "GuitarStrum" ? "chords |> GuitarVoicing()" : from; return compileSong(`tempo: 100\ntrack Src { sound: SoraotoSynth.ep_keys }\ntrack Out { sound: SoraotoSynth.nylon_guitar${m.name.startsWith("Guitar") ? "  performance: guitar" : ""} }\nsection A 2 { chords { C | G7 | }  Src { @8 c4 e g c5 g4 e c e | %  | }  Out = ${before} |> ${m.name}(${args}) }`); };
    const needed = m.arguments.filter((a) => a.required).map((a) => `${a.name}: ${{ grid: "1/16", by: "2st", every: "3", octave: "2", pattern: '"a~a~a~a~"' }[a.name]}`), given = m.arguments.filter((a) => a.default !== undefined && !(a.name === "timing" && a.default === "0")).map((a) => `${a.name}: ${a.default}`);
    const [short, long] = [await call(needed.join(", ")), await call([...needed, ...given].join(", "))], notes = (x: typeof short) => x.song.tracks.find((t) => t.name === "Out")!.events.map((e) => [e.start.value, e.duration.value, e.pitch, e.velocity]);
    assert.deepEqual([...short.diagnostics, ...long.diagnostics].map((d) => d.message), [], m.name); assert(notes(short).length, m.name); assert.deepEqual(notes(long), notes(short), m.name);
    // Its limits are those that the compiler keeps.
    for (const a of m.arguments) { const limit = /(more than|at least) (\d)/.exec(a.type); if (limit) { const low = limit[1] === "more than" ? "0beats" : a.name === "timing" || a.name === "spread" ? "-1/64" : String(Number(limit[2]) - 1); assert.match((await call([...needed.filter((n) => !n.startsWith(`${a.name}:`)), `${a.name}: ${low}`].join(", "))).diagnostics[0]?.message ?? "", new RegExp(a.name), `${m.name}.${a.name}: ${low}`); } }
  }
  for (const o of operators) assert(o.about && o.example.includes(o.name), o.name);
  const text = read("references/macros.md");
  for (const m of all) assert(text.includes(m.name), m.name);
  for (const [, name, args] of text.matchAll(/`(?:\|> |apply: )?([A-Z]\w+)\(([^`)]*)\)/g)) for (const [, key] of args.matchAll(/(\w+):/g)) assert(all.find((m) => m.name === name)?.arguments.some((a) => a.name === key), `${name}.${key}`);
});
