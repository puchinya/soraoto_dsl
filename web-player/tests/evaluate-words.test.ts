// How clearly words come through, against voices that are made here and whose mistakes are known. Plays nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RATE } from "../src/core/evaluate/meter.ts";
import { MARGIN } from "../src/core/evaluate/voice.ts";
import { CLEAR_COLUMNS, allClear, beside, clearCompared, clearRows, clearly, soundsOf, unclear } from "../src/core/evaluate/words.ts";
import { type Way, sings } from "./voices.ts";

const line = () => 7, WORDS = "さ し す せ そ さ し す せ そ さ";
const padded = (x: Float32Array) => { const y = new Float32Array(x.length + 2 * MARGIN); y.set(x, MARGIN); return y; };
let seed = 1;
/** The voice in a sound with noise of this level, from one second to another. */
async function heard(ways: Record<number, Way> = {}, { noise = 0, from = 0, to = Infinity, gain = 1, words = WORDS, language }: { noise?: number; from?: number; to?: number; gain?: number; words?: string; language?: string } = {}) {
  const { notes, voice, x } = await sings(ways, { words, language }), all = x.map((v, i) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return gain * v + (i >= from * RATE && i < to * RATE ? noise * (seed / 2 ** 30 - 1) : 0); });
  return clearly(notes, voice, 0, { beside: beside(padded(x), padded(all), x.length), start: 0, cover: () => "Pad" });
}

test("the reading tells the consonant and the vowel", () => {
  for (const [reading, consonant, vowel] of [["さ", "s", "a"], ["シ", "s", "i"], ["きゃ", "k", "a"], ["あ", "", "a"], ["を", "", "o"], ["うぃ", "w", "i"], ["ふぁ", "h", "a"], ["ヴ", "b", "u"], ["かー", "k", "a"], ["かぜ", "k", undefined], ["が", "g", "a"]]) assert.deepEqual(soundsOf(reading!), { consonant, ...(vowel && { vowel }) }, reading);
  for (const reading of ["空", "ん", "っ", "love", ""]) assert.equal(soundsOf(reading), undefined);
});

test("a consonant that is not there is found at its note, and only there", async () => {
  assert.deepEqual(unclear(await heard(), line).filter((r) => r.found === "consonant not heard"), []);
  const notes = await heard({ 6: { open: true } }), rows = unclear(notes, line);
  assert.deepEqual(notes.map((n) => n.clear.consonant_state).filter((s) => s === "not heard").length, 1, JSON.stringify(notes.map((n) => n.clear)));
  assert.deepEqual(rows.filter((r) => r.found === "consonant not heard").map((r) => [r.words, r.line, r.consonant]), [["し", 7, "s"]]);
});

test("what covers the voice lowers what is heard of it, where it does and by how much", async () => {
  const alone = await heard(), some = await heard({}, { noise: 0.05 }), much = await heard({}, { noise: 0.5 }), part = await heard({}, { noise: 0.5, from: 2, to: 4 }), soft = await heard({}, { gain: 0.1 });
  const middle = (n: typeof alone) => (allClear(n).audible_percent as { middle: number }).middle;
  assert(middle(alone) > 90 && middle(alone) > middle(some) && middle(some) > middle(much) + 10 && middle(much) < 45, `${middle(alone)} ${middle(some)} ${middle(much)}`);
  // Only what is beside the voice covers it, not how loud the whole is.
  assert(Math.abs(middle(soft) - middle(alone)) <= 3);
  const covered = unclear(part, line).filter((r) => r.found === "covered by the other tracks"); assert(covered.length > 0 && covered.every((r) => r.bar === 2 && r.covered_by === "Pad"), JSON.stringify(covered));
  const c = clearCompared(much, alone, line) as { clearer: number; less_clear: number; audible_percent: number[] }; assert.deepEqual([c.clearer, c.less_clear], [alone.length, 0]); assert(c.audible_percent[1] > c.audible_percent[0]);
  assert.equal((clearCompared(alone, much, line) as { less_clear: number }).less_clear, alone.length); assert.deepEqual((clearCompared(alone, alone, line) as { rows: object[] }).rows, []);
});

test("what cannot be told says why", async () => {
  const [first] = await heard(), foreign = await heard({}, { language: "en-US", words: "la la la la la la la la la la la" }), mute = await heard({ 4: { gain: () => 0 } }), kanji = await heard({}, { words: "空 し す せ そ さ し す せ そ さ" });
  assert.equal(first.clear.no_consonant, "begins after silence");
  assert(foreign.every((n) => n.clear.no_consonant === "only in Japanese" && n.clear.audible !== undefined)); assert.equal(mute[4].clear.no_consonant, "silent"); assert.equal(mute[4].clear.no_audible, "silent"); assert.equal(kanji[0].clear.no_consonant, "no reading in kana");
  for (const row of clearRows(mute, line)) assert.equal(row.length, CLEAR_COLUMNS.length);
  const { notes, voice } = await sings(); assert(clearly(notes, voice, 0).every((n) => n.clear.no_audible));
});
