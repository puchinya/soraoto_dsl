// The manual says what the app does: its examples compile, its words and keys are those of the screen, and both languages have the same pages.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SCALE_NAMES } from "../../engine/compiler/chords.ts";
import { CODES } from "../../engine/compiler/diagnostics.ts";
import { FUNCTIONS } from "../../engine/compiler/functions.ts";
import { TERMINALS } from "../../engine/compiler/lexer.ts";
import { STANDARD } from "../../engine/compiler/library.ts";
import { OPERATORS } from "../../engine/compiler/macros.ts";
import { ALLOWED, SPOKEN } from "../../engine/compiler/mix.ts";
import { FAMILIES } from "../../engine/compiler/performance.ts";
import { TYPES } from "../../engine/compiler/values.ts";
import { ABOUT, DEVICES, INSTALL, fixOf } from "../src/components/about.ts";
import { KEYS } from "../src/components/keys.ts";
import { type PackedManual, exampleIn, folded, search, unpacked } from "../src/core/manual.ts";
import { errorsOf } from "../src/core/song.ts";
import { en } from "../src/i18n/en.ts";
import { ja } from "../src/i18n/ja.ts";
import { type Language, manualInApp, manualFiles, descriptions, devices, firstOf, grammar, manualFolders, manualOf } from "../scripts/manual.ts";
import { markdown } from "../scripts/markdown.ts";
import { compileSong } from "../scripts/songs.ts";

const manuals = { ja: manualOf("ja"), en: manualOf("en") }, languages = ["ja", "en"] as Language[], files = manualFiles();

test("both languages have the same pages, headings, figures and examples", () => {
  const shape = (l: Language) => ({
    parts: manuals[l].parts.map((p) => [p.id, p.pages]), examples: Object.keys(manuals[l].examples),
    pages: Object.values(manuals[l].pages).map((p) => [p.id, p.sections.map((s) => s.id), [...p.html.matchAll(/<(img|ol|ul|table|aside|pre|li)\b/g)].map((m) => m[1]).join(" "), [...p.html.matchAll(/data-page="([^"]+)"/g)].map((m) => m[1]).sort()]),
    figures: [...manuals[l].used.figures].map((f) => f.replace(`/${l}/`, "/")), keys: manuals[l].used.keys,
  });
  assert.deepEqual(shape("en"), shape("ja"));
  assert.equal(Object.keys(manuals.ja.pages).length, 126);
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

test("what stands inside a macro of the reference compiles", async () => {
  for (const l of languages) {
    assert(manuals[l].used.bodies.length > 12);
    for (const { page, text } of manuals[l].used.bodies) {
      const made = await compileSong(`key: C.major\ntrack Lead { sound: SoraotoSynth.ep_keys }\nmacro Try($input: Notes) -> Notes {\n${text}\n}\nsection A 4 { Lead { @8 loop { [c4 e]!f g3 a4 g b3 c5 [c4 g] e | } } |> Try() }`);
      assert.deepEqual(errorsOf(made).map((e) => e.message), [], `${l}/${page}: ${text}`); assert(made.plan.length > 0);
    }
  }
});

test("the reference of the language has every type, function and operator of the compiler", () => {
  const codes = (html: string) => [...html.matchAll(/<code>(.*?)<\/code>/g)].map((m) => m[1]), sorted = (all: Iterable<string>) => [...new Set(all)].sort();
  for (const l of languages) {
    const { pages } = manuals[l], rows = (page: string) => [...pages[page].html.matchAll(/<th scope="row">(.*?)<\/th>/g)].flatMap((m) => codes(m[1]));
    assert.deepEqual(sorted(rows("lang-types").map((c) => c.replace(/&lt;.*/, "")).filter((c) => /^[A-Z]/.test(c))), sorted(TYPES), l);
    // `clamp(x, lo, hi)`: the arguments are those of the compiler, too.
    assert.deepEqual(sorted(rows("lang-functions").filter((c) => c.endsWith(")"))), sorted(Object.entries(FUNCTIONS).map(([name, args]) => `${name}(${args.join(", ")})`)), l);
    assert.deepEqual(sorted([...pages["lang-streams"].html.matchAll(/<h2 id="[^"]+">(<code>.*?)<\/h2>/g)].flatMap((m) => codes(m[1]))), sorted(Object.keys(OPERATORS)), l);
    for (const { args } of Object.values(OPERATORS)) for (const a of args) assert(pages["lang-streams"].html.includes(`<code>${a}</code>`), `${l}: ${a}`);
  }
});

test("the reference of the language leaves out no word, setting, error or rule", () => {
  const codes = (html: string) => new Set([...html.matchAll(/<code>(.*?)<\/code>/g)].map((m) => m[1]));
  const reserved = /^RESERVED = \(\?:(.*?)\)/m.exec(TERMINALS)![1].split("|"), families = Object.entries(FAMILIES).flatMap(([name, f]) => [name, ...[f.options, f.attributes, f.controls].flatMap((o) => Object.keys(o))]).map((k) => k.replace(/\.\*$/, ""));
  assert(reserved.length > 40);
  for (const l of languages) {
    const { pages, used } = manuals[l], index = codes(pages["lang-index"].html), lexical = codes(pages["lang-lexical"].html);
    for (const word of reserved) assert(lexical.has(word) && index.has(word), `${l}: ${word}`);
    for (const word of [...Object.values(ALLOWED).flat(), ...families, ...Object.keys(FUNCTIONS), ...Object.keys(OPERATORS), ...Object.keys(STANDARD), ...TYPES, ...SCALE_NAMES]) assert(index.has(word), `${l}: ${word}`);
    for (const [name, f] of Object.entries(FAMILIES)) for (const key of [f.options, f.attributes, f.controls].flatMap((o) => Object.keys(o))) assert(pages["lang-performance"].html.includes(key.replace(/(pedal)\..*|\.\*$/, "$1")), `${l}: ${name}.${key}`);
    for (const [kind, items] of Object.entries(ALLOWED)) for (const item of items) assert(pages["lang-channels"].html.includes(`<code>${item}`), `${l}: ${kind}.${item}`);
    for (const name of SCALE_NAMES) assert(codes(pages["lang-song"].html).has(name), `${l}: ${name}`);
    assert.deepEqual([...pages["lang-errors"].html.matchAll(/<code>([A-Z]+-\d{4})<\/code>/g)].map((m) => m[1]).sort(), [...new Set(Object.values(CODES).map((c) => String(c).replace(/^SORAOTO-/, "")))].sort(), l);
    assert.deepEqual([...used.grammar].sort(), Object.keys(grammar()).sort(), l);
  }
});

test("the words of the screen are those of the app", () => {
  for (const [l, tree] of [["ja", ja], ["en", en]] as const) {
    const all = new Set(Object.values(tree).flatMap((group) => Object.values(group as Record<string, string>))), signs = new Set(["M", "S", "R"]);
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
  for (const to of [...Object.values(ABOUT), INSTALL]) assert(there(to), to);
  // What the compiler really says about each kind of mistake.
  const song = (lead: string, more = "", track = "sound: SoraotoSynth.soft_lead") => `key: C.major\ntrack Lead { ${track} }\n${more}\nsection A 2 {\n  chords { C | G | }\n  ${lead}\n}\n`, notes = "Lead { @4 c4 d4 e4 f4 | _ | }";
  for (const [kind, text] of Object.entries({
    beats: song("Lead { @4 c4 d4 e4 | _ | }"), bars: song("Lead { @4 c4 d4 e4 f4 | }"), twice: song(notes, "track Lead { sound: SoraotoSynth.soft_lead }"), unknown: song("Lead { $nothing | _ | }"),
    octave: song("Lead { @4 c d e f | _ | }"), chords: song("Lead = chords"), unused: song(notes, "let riff = { @4 c4 d4 e4 f4 | }"), words: song(`${notes}\n  Lead.lyrics { "la" }`), open: song("Lead { @4 c4 d4 e4 f4 | _ |"),
  })) {
    const said = (await compileSong(text)).diagnostics.map((d) => d.message);
    assert(said.some((m) => fixOf(m) === `mistakes#${kind}`), `${kind}: ${said.join(" / ")}`); assert(there(`mistakes#${kind}`), kind);
  }
  assert(there("mistakes#plugins")); assert.equal(fixOf("Something new"), undefined);
});

test("the reference has every control, preset, macro and setting of the app once", () => {
  const catalog = Object.entries(devices()), once = (got: string[], wanted: string[]) => assert.deepEqual([...got].sort(), [...new Set(wanted)].sort());
  assert.deepEqual(Object.keys(DEVICES).sort(), catalog.map(([n]) => n).sort());
  for (const l of languages) {
    const { used, pages } = manuals[l];
    once(used.parameters, catalog.flatMap(([n, e]) => e.parameters.map((p) => `${n}.${firstOf(p.path)}`)));
    once(used.presets, catalog.flatMap(([n, e]) => Object.keys(e.presets).map((p) => `${n}.${p}`)));
    once(used.macros, Object.keys(STANDARD));
    for (const [name, page] of Object.entries(DEVICES)) assert.equal(pages[page]?.title, name, `${l}/${page}`);
  }
  const dialog = readFileSync(new URL("../src/components/SettingsDialog.vue", import.meta.url), "utf8"), keys = [...dialog.matchAll(/<SettingRow[^>]*? :label="t\('([^']+)'\)"/g)].map((m) => m[1]);
  assert(keys.length > 25, String(keys.length));
  for (const [l, tree] of [["ja", ja], ["en", en]] as const) for (const k of keys) {
    const [group, name] = k.split("."), text = (tree as unknown as Record<string, Record<string, string>>)[group][name];
    assert(manuals[l].used.labels.some((u) => u.page === "settings" && u.text === text), `${l}: ${text}`);
  }
});

test("the Japanese descriptions are those of the catalog, with the same numbers", () => {
  const own = descriptions(), numbers = (text: string) => new Set(text.replaceAll(/(\d),(\d{3})/g, "$1$2").match(/\d+(?:\.\d+)?/g));
  assert.deepEqual(Object.keys(own).sort(), Object.keys(devices()).sort());
  for (const [name, { parameters, presets }] of Object.entries(devices())) {
    const first = parameters.filter((p) => firstOf(p.path) === p.path);
    // Those that differ only in their number do the same in English, too.
    for (const p of parameters) { const f = first.find((x) => x.path === firstOf(p.path))!; assert.deepEqual([p.type, p.min, p.max, p.unit, p.values], [f.type, f.min, f.max, f.unit, f.values], `${name}.${p.path}`); }
    assert.deepEqual(Object.keys(own[name].parameters).sort(), first.map((p) => p.path).sort(), name);
    assert.deepEqual(Object.keys(own[name].presets ?? {}).sort(), Object.keys(presets).sort(), name);
    for (const p of first) {
      assert.deepEqual(Object.keys(own[name].choices?.[p.path] ?? {}).sort(), [...(p.values ?? [])].sort(), `${name}.${p.path}`);
      const said = numbers(`${own[name].parameters[p.path]} ${Object.values(own[name].choices?.[p.path] ?? {}).join(" ")}`);
      for (const n of numbers(p.description.replace(/^Only for \w+\. /, "").replace(/ of band 1\b|band 1\b/g, ""))) assert(said.has(n), `${name}.${p.path}: ${n}`);
    }
  }
});

test("a default is the one that a song gets", async () => {
  const row = (page: string, path: string) => new RegExp(`<code>${path}</code></th><td><small>.*?Default (.*?)</small>`).exec(manuals.en.pages[page].html.replaceAll("<wbr>", ""))![1];
  assert.equal(row("stereo-delay", "ping_pong"), "<code>false</code>"); assert.equal(row("stereo-delay", "mix"), "0.25"); assert.equal(row("eq", "band1_enabled"), "<code>false</code>");
  for (const module of Object.keys(SPOKEN)) assert(Object.values(devices()).some((d) => d.module === module), module);
});

test("a table about something unknown is refused", () => {
  assert.throws(() => markdown("::macro Swing\n| `grid` | text |\n", { block: (_, rows) => { assert.deepEqual(rows, [["<code>grid</code>", "text"]]); throw new Error("rows"); } }), /rows/);
  assert.equal(markdown("| a | b |\n|---|---|\n| `x |> y` | z |").html.match(/<t[dh]\b/g)!.length, 4);
});

test("the search finds pages by the words of people", () => {
  const first = (l: Language, query: string) => search(manuals[l], query)[0]?.page;
  assert.equal(first("ja", "音が出ない"), "no-sound"); assert.equal(first("ja", "鳴らない"), "no-sound"); assert.equal(first("ja", "プツプツ"), "dropouts"); assert.equal(first("ja", "ぷつぷつ"), "dropouts");
  assert.equal(first("ja", "ショートカット"), "keys"); assert.equal(first("ja", "GOOGLE drive"), "sync"); assert.equal(first("ja", "同期できない"), "not-synced"); assert.equal(first("ja", "ビブラート"), "singing-pitch"); assert.equal(first("en", "sidechain"), "sidechain");
  for (const [word, page] of [["転調", "song-settings"], ["ラウドネス", "loudness"], ["曲線", "automation"]]) assert.equal(first("ja", word), page); assert.equal(first("ja", "ドラム 打ち込む"), "first-drums");
  for (const [word, page] of [["マクロ 自作", "make-macro"], ["flat_map", "lang-streams"], ["clamp", "lang-functions"], ["match", "lang-expressions"], ["予約語", "lang-lexical"], ["ダッキング", "lang-routing"], ["EBNF", "lang-grammar"]]) assert.equal(first("ja", word), page); assert.equal(first("en", "create a macro"), "make-macro");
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
  assert.equal([...files.keys()].filter((f) => f.endsWith("index.html")).length, 1 + 2 * 127);
  assert.deepEqual(manualFolders().map((f) => `${f.slice(1)}/index.html`).sort(), [...files.keys()].filter((f) => f.endsWith("index.html")).sort());
  for (const [file, body] of files) {
    if (file.endsWith(".html")) for (const [, to] of String(body).matchAll(/(?:href|src)="\/(manual\/[^"#]*)/g)) assert(files.has(to.endsWith("/") ? `${to}index.html` : to), `${file} → ${to}`);
    if (file.endsWith(".webp")) assert(body.length <= 150_000, `${file} is ${body.length} bytes`);
  }
  const own = manualInApp(), kept = [...files].filter(([f]) => own.has(f));
  assert(kept.reduce((n, [, b]) => n + Buffer.byteLength(b), 0) <= 4_500_000);
  assert(kept.every(([f]) => /\.(json|webp)$/.test(f)) && kept.some(([f]) => f === "manual/en.json"));
  // The file has no text twice, and what is read from it is the whole manual.
  for (const l of languages) { const { used: _, ...whole } = manuals[l]; assert.deepEqual(unpacked(JSON.parse(String(files.get(`manual/${l}.json`))) as PackedManual), whole); }
  // The texts of the guide are kept, and its pictures are not.
  assert(manuals.ja.pages.mix && own.has("manual/figures/ja/drums.webp") && !own.has("manual/figures/ja/mixer.webp") && files.has("manual/figures/ja/mixer.webp"));
});
