// The manual says what the app does: its examples compile, its words and keys are those of the screen, and both languages have the same pages.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ABOUT, fixOf } from "../src/components/about.ts";
import { KEYS } from "../src/components/keys.ts";
import { exampleIn, folded, search } from "../src/core/manual.ts";
import { errorsOf } from "../src/core/song.ts";
import { en } from "../src/i18n/en.ts";
import { ja } from "../src/i18n/ja.ts";
import { type Language, manualInApp, manualFiles, manualFolders, manualOf } from "../scripts/manual.ts";
import { markdown } from "../scripts/markdown.ts";
import { compileSong } from "../scripts/songs.ts";

const manuals = { ja: manualOf("ja"), en: manualOf("en") }, languages = ["ja", "en"] as Language[], files = manualFiles();

test("both languages have the same pages, headings, figures and examples", () => {
  const shape = (l: Language) => ({
    parts: manuals[l].parts.map((p) => [p.id, p.pages]), examples: Object.keys(manuals[l].examples),
    pages: Object.values(manuals[l].pages).map((p) => [p.id, p.sections.map((s) => s.id), [...p.html.matchAll(/<(img|ol|ul|table|aside|pre|li)\b/g)].map((m) => m[1]).join(" "), [...p.html.matchAll(/data-page="([^"]+)"/g)].map((m) => m[1])]),
    figures: [...manuals[l].used.figures].map((f) => f.replace(`/${l}/`, "/")), keys: manuals[l].used.keys,
  });
  assert.deepEqual(shape("en"), shape("ja"));
  assert.equal(Object.keys(manuals.ja.pages).length, 49);
  for (const l of languages) for (const p of Object.values(manuals[l].pages)) assert(p.words.length > 2 && p.title && p.lead, `${l}/${p.id}`);
});

test("every example is a song without a mistake, and what the text shows of it is in it", async () => {
  for (const l of languages) {
    const { examples, used, pages } = manuals[l];
    assert(Object.keys(examples).length >= 3);
    for (const [name, text] of Object.entries(examples)) {
      const made = await compileSong(text);
      assert.deepEqual(errorsOf(made).map((e) => `${e.line}: ${e.message}`), [], `${l}/${name}`);
      assert(made.plan.length > 0, name);
    }
    for (const { page, text } of used.snippets) for (const line of text.split("\n")) assert(Object.entries(examples).some(([name, song]) => pages[page].html.includes(`data-example="${name}"`) && song.includes(line.trim())), `${l}/${page}: ${line}`);
  }
});

test("the words of the screen are those of the app", () => {
  for (const [l, tree] of [["ja", ja], ["en", en]] as const) {
    const all = new Set(Object.values(tree).flatMap((group) => Object.values(group as Record<string, string>))), signs = new Set(["M", "S"]);
    for (const { page, text } of manuals[l].used.labels) assert(all.has(text) || signs.has(text) || [...all].some((a) => /\{\w+\}/.test(a) && new RegExp(`^${a.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "\\S+")}$`).test(text)), `${l}/${page}: ${text}`);
  }
});

test("the keys are those that the app has", () => {
  const known = new Set(KEYS.flatMap((g) => g.keys.map(([k]) => k)));
  for (const l of languages) {
    for (const { page, keys } of manuals[l].used.keys) assert(known.has(keys), `${l}/${page}: ${keys}`);
    for (const k of known) assert(manuals[l].pages.keys.html.includes(`data-keys="${k.replaceAll("&", "&amp;")}"`), k);
  }
});

test("a text with unknown signs is refused", () => {
  for (const bad of ["#### Too deep", "* a star list", "+ a plus list", "text with <b>tags</b>", "an ![image](x.webp) in a line", "one **bold", "a `code", "> a quote", "> [!NOTE]\n> text", "```js", "| a | b |\n| 1 | 2 |", "| a | b |\n|---|---|\n| 1 |", "1. one\n3. three", "a\n\n  indented", "::keys", "**label**", "[[Mod+Z]]"]) assert.throws(() => markdown(bad), /^Error: Line /, bad);
  assert.equal(markdown("# A & B {#a}\n\n- one\n- `<x>` [two](https://a.b/?c&d)").html, '<h1 id="a">A &amp; B</h1>\n<ul><li>one</li><li><code>&lt;x&gt;</code> <a href="https://a.b/?c&amp;d">two</a></li></ul>');
});

test("the screen leads to pages and headings that are there", async () => {
  const there = (to: string) => { const [page, heading] = to.split("#"); return !!manuals.ja.pages[page] && (!heading || manuals.ja.pages[page].sections.some((s) => s.id === heading)); };
  for (const to of Object.values(ABOUT)) assert(there(to), to);
  // What the compiler really says about each kind of mistake.
  const song = (lead: string, more = "", track = "sound: SuperSynth.soft_lead") => `key: C.major\ntrack Lead { ${track} }\n${more}\nsection A 2 {\n  chords { C | G | }\n  ${lead}\n}\n`, notes = "Lead { @4 c4 d4 e4 f4 | _ | }";
  for (const [kind, text] of Object.entries({
    beats: song("Lead { @4 c4 d4 e4 | _ | }"), bars: song("Lead { @4 c4 d4 e4 f4 | }"), twice: song(notes, "track Lead { sound: SuperSynth.soft_lead }"), unknown: song("Lead { $nothing | _ | }"),
    octave: song("Lead { @4 c d e f | _ | }"), chords: song("Lead = chords"), unused: song(notes, "let riff = { @4 c4 d4 e4 f4 | }"), words: song(`${notes}\n  Lead.lyrics { "la" }`), open: song("Lead { @4 c4 d4 e4 f4 | _ |"),
  })) {
    const said = (await compileSong(text)).diagnostics.map((d) => d.message);
    assert(said.some((m) => fixOf(m) === `mistakes#${kind}`), `${kind}: ${said.join(" / ")}`); assert(there(`mistakes#${kind}`), kind);
  }
  assert(there("mistakes#plugins")); assert.equal(fixOf("Something new"), undefined);
});

test("the search finds pages by the words of people", () => {
  const first = (l: Language, query: string) => search(manuals[l], query)[0]?.page;
  assert.equal(first("ja", "音が出ない"), "no-sound"); assert.equal(first("ja", "鳴らない"), "no-sound"); assert.equal(first("ja", "プツプツ"), "dropouts"); assert.equal(first("ja", "ぷつぷつ"), "dropouts");
  assert.equal(first("ja", "ショートカット"), "keys"); assert.equal(first("ja", "GOOGLE drive"), "sync"); assert.equal(first("ja", "同期できない"), "not-synced"); assert.equal(first("ja", "ビブラート"), "singing-pitch"); assert.equal(first("en", "sidechain"), "sends");
  for (const [word, page] of [["転調", "song-settings"], ["ラウドネス", "loudness"], ["曲線", "automation"]]) assert.equal(first("ja", word), page); assert.equal(first("ja", "ドラム 打ち込む"), "first-drums");
  assert.equal(first("en", "no sound"), "no-sound"); assert.equal(first("en", "latency"), "delay"); assert.equal(first("en", "SHORTCUTS"), "keys");
  assert.deepEqual(search(manuals.ja, "  "), []); assert.deepEqual(search(manuals.ja, "ドラム ありえない言葉"), []);
  const [hit] = search(manuals.en, "Bluetooth earphones");
  assert.equal(hit.text.map((t) => t.text).join("").replaceAll("…", "").length > 20 && hit.text.some((t) => t.hit && folded(t.text) === "bluetooth"), true);
  assert(hit.section);
});

test("an address asks only for a name", () => {
  assert.equal(exampleIn("#example=first-beat"), "first-beat");
  for (const bad of ["", "#example=", "#example=A", "#example=a/b", "#example=title: x", "#state=1&example=a", `#example=${"a".repeat(41)}`]) assert.equal(exampleIn(bad), undefined, bad);
});

test("the public pages, and what the app keeps", () => {
  assert.equal([...files.keys()].filter((f) => f.endsWith("index.html")).length, 1 + 2 * 50);
  assert.deepEqual(manualFolders().map((f) => `${f.slice(1)}/index.html`).sort(), [...files.keys()].filter((f) => f.endsWith("index.html")).sort());
  for (const [file, body] of files) {
    if (file.endsWith(".html")) for (const [, to] of String(body).matchAll(/(?:href|src)="\/(manual\/[^"#]*)/g)) assert(files.has(to.endsWith("/") ? `${to}index.html` : to), `${file} → ${to}`);
    if (file.endsWith(".webp")) assert(body.length <= 150_000, `${file} is ${body.length} bytes`);
  }
  const own = manualInApp(), kept = [...files].filter(([f]) => own.has(f));
  assert(kept.reduce((n, [, b]) => n + b.length, 0) <= 3_000_000);
  assert(kept.every(([f]) => /\.(json|webp)$/.test(f)) && kept.some(([f]) => f === "manual/en.json"));
  // The texts of the guide are kept, and its pictures are not.
  assert(manuals.ja.pages.mix && own.has("manual/figures/ja/drums.webp") && !own.has("manual/figures/ja/mixer.webp") && files.has("manual/figures/ja/mixer.webp"));
});
