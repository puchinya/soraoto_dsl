// The guide of a plugin, as the screen shows it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog } from "../scripts/songs.ts";
import { guideOf, type Part } from "../src/core/plugin/guide.ts";

const flat = (parts: Part[]): string => parts.map((p) => (typeof p === "string" ? p : `<${p.tag}${p.href ? ` ${p.href}` : ""}${p.start ? ` ${p.start}` : ""}>${flat(p.parts)}</>`)).join(""), show = (source: string) => flat(guideOf(source));

test("headings, text, code and links", () => {
  assert.equal(show("# Name\n\nOne\ntwo `a|b` **bold `x`**\n\n## Use\n### More\n"), "<p>One\ntwo <code>a|b</> <strong>bold <code>x</></></><h3>Use</><h4>More</>");
  assert.equal(show("```soraoto\n# no title\n\n- a\n```\nafter"), "<pre># no title\n\n- a</><p>after</>");
  assert.equal(show("text\n\n    a {\n\n      b\n\nend"), "<p>text</><pre>a {\n\n  b</><p>end</>");
  assert.equal(show("[a](https://a.b/c) https://d.e/#音域、次 (https://f.g/)."), "<p><a https://a.b/c>a</> <a https://d.e/#音域>https://d.e/#音域</>、次 (<a https://f.g/>https://f.g/</>).</>");
});
test("lists, also inside each other", () => {
  assert.equal(show("- a\n  - b\n    more\n  - c\n- d"), "<ul><li>a<ul><li>b\nmore</><li>c</></></><li>d</></>");
  assert.equal(show("1. a\n\n2. b\n\ntext\n\n3. c"), "<ol><li>a</><li>b</></><p>text</><ol 3><li>c</></>");
});
test("tables, also with missing cells", () => {
  assert.equal(show("| a | b |\n|---|:-:|\n| `x|y` | 1 |\n| z |\nafter"), "<table><tr><th>a</><th>b</></><tr><td><code>x|y</></><td>1</></><tr><td>z</><td></></></><p>after</>");
  assert.equal(show("| no | table |"), "<p>| no | table |</>");
  assert.equal(show("| a ` b | c |\n|---|---|"), "<table><tr><th>a ` b</><th>c</></></>");
});
test("what is unknown or not safe stays text", () => {
  for (const text of ["<img src=x onerror=alert(1)>", "[a](javascript:alert)", "[a](http://a.b)", "[a](//a.b)", "open ** and ` and [a](", "::block"]) assert.equal(show(text), `<p>${text}</>`);
  assert.equal(show("![a](https://a.b/c.png)"), "<p><a https://a.b/c.png>a</></>");
  assert.equal(show("```\nnever ends"), "<pre>never ends</>"); assert.deepEqual(guideOf(""), []);
});
test("the longest guide that is allowed takes no time", () => {
  for (const piece of ["[", "[a](", "`", "**", "|", "| `", "https://", "- ", "\n- a\n ", "#", "\n\n", " "]) { const from = performance.now(); guideOf(piece.repeat(65_536 / piece.length)); assert(performance.now() - from < 1500, `${JSON.stringify(piece)}: ${performance.now() - from} ms`); }
  guideOf(Array.from({ length: 350 }, (_, i) => `${" ".repeat(i)}- a`).join("\n"));
});
test("nothing of the guides in the app stays unformatted", () => {
  const guides = Object.values(catalog).flatMap((e) => e.texts?.["docs/guide.md"] ?? []);
  assert(guides.length >= 2);
  const plain = (parts: Part[]): string => parts.map((p) => (typeof p === "string" ? p : p.tag === "code" || p.tag === "pre" ? "" : plain(p.parts))).join("\n");
  for (const guide of guides) { assert(show(guide).includes("<table>")); assert.doesNotMatch(plain(guideOf(guide)), /`|\*\*|^#|^\||\]\(/m); }
});
