// The lines of the words, and what of them has been sung.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compile } from "../../engine/compiler/index.ts";
import { catalog } from "../scripts/songs.ts";
import { moodsOf, notesSung, rowAt, rowsOf, singersOf, sungOf, textIn, waited, waits } from "../src/core/lyrics.ts";
import { facesOf, wordFrom } from "../src/edit/words.ts";

const song = (text: string) => { const { song, diagnostics } = compile(text, { catalog }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), []); return song!; };
const one = (notes: string, words: string, more = "") => song(`track V { sound: SoraotoSynth.vocal_ah }\n${more}section A 2 { V { ${notes} } V.lyrics { ${words} } }`);
const said = (s: ReturnType<typeof song>, track: string | null = null) => rowsOf(s, track).map((r) => r.voices.map((v) => v.pieces.map((p) => p.text + (p.reading ? `(${p.reading})` : "") + (p.space ? "/" : "")).join("")).join(" + "));

test("readings stand over the letters, and lines end at the marks", () => {
  const s = one("@4 c4 d e f | c4 d e _ |", '"今{きょ}{う} は|" "涙{なみだ} の/ い ろ|"');
  assert.deepEqual(said(s), ["今(きょう)は", "涙(なみだ)の/いろ"]);
  const [first, second] = rowsOf(s, null);
  assert.deepEqual([first.from, first.to, second.from, second.to], [0, 3, 3, 7]);
  assert.equal(first.voices[0].pieces[0].parts.length, 2);
  assert.equal(textIn(second.voices[0]), "涙の いろ");
  // Kana need no reading over them.
  assert.deepEqual(said(one("@4 c4 d e f | c4 _:3 |", '"き み は{わ} {え} こ|"')), ["きみはこ"]);
});
test("a held word fills slowly, and a rest ends a line without marks", () => {
  const s = one("@4 c4 d _ e | f4 _ c d |", '"あ _ い う え お"'), rows = rowsOf(s, null);
  assert.deepEqual(said(s), ["あ", "いう", "えお"]);
  const [a] = rows[0].voices[0].pieces;
  assert.deepEqual(a.parts, [{ from: 0, to: 2 }]);
  assert.deepEqual([0, 1, 2, 9].map((b) => sungOf(a, b)), [0, 0.5, 1, 1]);
  assert.equal(rows[1].from, 3);
});
test("long words without marks are cut, and nothing gets lost", () => {
  const letters = [..."あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ"], s = one("@16 c4 d e f g a b c5 c4 d e f g a b c5 | c4 d e f g a b c5 c4 d e f g a _:2 |", `"${letters.join("")}"`), rows = rowsOf(s, null);
  assert.ok(rows.length > 1); assert.equal(rows.map((r) => textIn(r.voices[0])).join(""), letters.join(""));
});
test("each repeat and each verse has its own lines, in beats from the first sound", () => {
  const s = song('tempo: 90\ntrack V { sound: SoraotoSynth.vocal_ah }\nsection I 4 { V { @4 _:4 | _:4 | _:4 | _:4 | } }\nsection A 1 { tempo: 180 V { @4 c4 d e f | } V.lyrics { "あ い う え|" } V.lyrics 2 { "か き く け|" } }\narrangement { I A A(lyrics: 2) }'), rows = rowsOf(s, null);
  assert.deepEqual(said(s), ["あいうえ", "かきくけ"]);
  assert.deepEqual(rows.map((r) => r.from), [16, 20]); assert.deepEqual(rows.map((r) => r.gap), [0, null]);
  // The next line comes early only when nobody sings.
  assert.deepEqual([0, 14.9, 15, 19.9, 20, 30].map((b) => rowAt(rows, b)), [-1, -1, 0, 0, 1, 1]);
  assert.equal(waits(rows, -1, 3), true); assert.equal(waits(rows, 0, 17), false); assert.equal(waited(rows, 0, 7.5), 1.5);
});
const DUO = (words: string) => song(`track V { sound: SoraotoSynth.vocal_ah }\ntrack H { sound: SoraotoSynth.vocal_ah }\ntrack K { sound: SoraotoSynth.ep_keys }\nsection Q 1 { K { c4:1 | } }\nsection A 1 { V { @4 c4 d e f | } H { @4 e4 f g a | } K { c4:1 | } V.lyrics { "あ い う え|" } H.lyrics { "${words}|" } }\narrangement { Q A }`);
test("who sings at the same time stands together", () => {
  const s = DUO("la la la la"), rows = rowsOf(s, null);
  assert.deepEqual(singersOf(s), ["V", "H"]);
  assert.deepEqual(said(s), ["あいうえ + lalalala"]); assert.deepEqual(said(s, "H"), ["lalalala"]);
  assert.deepEqual(rows[0].voices.map((v) => v.tracks), [["V"], ["H"]]);
  // The same words stand there once, with both names.
  assert.deepEqual(rowsOf(DUO("あ い う え"), null).map((r) => r.voices.map((v) => v.tracks)), [[["V", "H"]]]);
  assert.deepEqual(moodsOf(s), ["stars", "sparks"]); assert.equal(notesSung(s, ["V"]).length, 4);
});
test("a word is taken apart and put together", () => {
  assert.deepEqual(facesOf("今日{きょう}"), { surface: "今日", reading: "きょう" }); assert.deepEqual(facesOf("{う}"), { surface: "", reading: "う" }); assert.deepEqual(facesOf("か"), { surface: "か", reading: null }); assert.deepEqual(facesOf("{{a"), { surface: "{a", reading: null });
  assert.equal(wordFrom("今日", "きょう"), "今日{きょう}"); assert.equal(wordFrom("", "う"), "{う}"); assert.equal(wordFrom("か", ""), "か");
  assert.equal(wordFrom("今日", ""), undefined); assert.equal(wordFrom("", ""), undefined); assert.equal(wordFrom("a b", ""), undefined);
});
