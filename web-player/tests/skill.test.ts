// The skill about soraotoDSL: every example compiles, and every answer is short enough for an agent.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { catalog, compileSong } from "../scripts/songs.ts";
import { TOPICS } from "../src/core/agent.ts";
import { LIMIT } from "../src/core/answers.ts";

const folder = new URL("../public/skills/soraoto-dsl/", import.meta.url), read = (file: string) => readFileSync(new URL(file, folder), "utf8");
const files = ["SKILL.md", ...readdirSync(new URL("references/", folder)).map((f) => `references/${f}`)];

test("the topics are the files, and the overview names them all", () => {
  assert.deepEqual(files.slice(1).map((f) => f.slice(11, -3)).sort(), TOPICS.slice(1).sort());
  for (const topic of TOPICS.slice(1)) assert.match(read("SKILL.md"), new RegExp(`^- \`${topic}\`:`, "m"));
});
for (const file of files) test(`${file}: short, and its examples have no mistake`, async () => {
  const text = read(file);
  assert(text.length <= LIMIT, `${text.length} characters`);
  const blocks = [...text.matchAll(/^```soraoto ?(\w*)\n([^]*?)^```$/gm)];
  assert(blocks.length || file.endsWith("mistakes.md"));
  for (const [, kind, body] of blocks) {
    const section = kind === "pattern" ? `section A${/free/.test(body) ? " 2" : ""} { Lead ${body.trim()} }` : kind === "drums" ? `section A { Drums ${body.trim()} }` : body;
    const parts = new Set([...section.matchAll(/(?:^|[{\s])([A-Z]\w*)(?:\.[\w.]+)?\s*(?=[{=]|\.)/g)].map((m) => m[1]).filter((n) => /^(Lead|Keys|Bass|Arp|Drums)$/.test(n)));
    const song = kind ? `key: C.major\n${[...parts].map((n) => `track ${n} { sound: ${n === "Drums" ? "DrumMachine.pop" : "SuperSynth.mono_lead"} }`).join("\n")}\n${section}` : /^section/m.test(body) ? body : `${body}\nsection A 1 { }`;
    const made = await compileSong(song);
    assert.deepEqual(made.diagnostics.map((d) => `${d.line}:${d.column} ${d.message}`), [], song);
  }
});
test("the effects and presets that the skill names exist", () => {
  for (const [, name, preset] of read("references/effects.md").matchAll(/\b([A-Z]\w+)\.([a-z]\w*)/g)) assert(catalog[name].presets[preset], `${name}.${preset}`);
});
test("the lanes and the names of the skill are those of the player", async () => {
  const lanes = /^- Lanes of DrumMachine: (.*)\.$/m.exec(read("references/drums.md"))![1].split(" ");
  assert.deepEqual((await compileSong(`track D { sound: DrumMachine.pop }\nsection A 1 { D { ${lanes.map((l) => `${l}: x... x... x... x... |`).join("\n")} } }`)).diagnostics, []);
  for (const [, name] of [...files.map(read).join("\n").matchAll(/\bSuperSynth\.(\w+)/g)]) assert(catalog.SuperSynth.presets[name], name);
});
