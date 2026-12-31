// Offsets of phonemes, as they are written after a note.
import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../engine/compiler/index.ts";
import { catalog } from "../scripts/songs.ts";
import { even, moved, unused, withOffsets } from "../src/edit/phonemes.ts";

test("one value changes, and what does nothing is not written", () => {
  assert.deepEqual(moved([], 1, 0.0104), [0, 0.01]);
  assert.deepEqual(moved([-0.03, 0.01], 1, 0), [-0.03]);
  assert.deepEqual(moved([0, 0.01], 1, 0), []);
  assert.deepEqual(moved([0.01, 0, 0.02], 0, 0), [0, 0, 0.02]);
  assert.deepEqual(moved([0.01], 64, 1), [0.01]);
  assert.deepEqual([even(-0.0004), even(12), even(-12)], [0, 10, -10]);
});

test("values without a phoneme are found", () => {
  assert.deepEqual(unused([0.1, 0.1, 0.1, 0, 0.1], 2, true), [4]);
  assert.deepEqual(unused([0.1, 0.1, 0.1], 2, false), [2]);
  assert.deepEqual(unused([0.1], 0, false), [0]);
  assert.deepEqual(unused([0.1, 0, 0], 1, false), []);
});

test("the text beside the other attributes, which the compiler reads", () => {
  assert.equal(withOffsets("", [-0.03, 0, 0.0105]), "{ phoneme_offsets: [-30ms, 0ms, 10.5ms] }");
  assert.equal(withOffsets("{ gate: 0.8  phoneme_offsets: [1ms] }", [0.002]), "{ gate: 0.8  phoneme_offsets: [2ms] }");
  assert.equal(withOffsets("{ phoneme_offsets: [1ms] }", []), "");
  assert.equal(withOffsets("{ gate: 0.8  phoneme_offsets: [1ms] }", [0]), "{ gate: 0.8 }");
  const text = withOffsets("{ gate: 0.8 }", [-0.03, 0.0105]), { song, diagnostics } = compile(`track V { sound: SoraotoSynth.vocal_ah performance: vocal }\nsection A 1 { V { @1 c4${text} | } }`, { catalog });
  assert.deepEqual([diagnostics.map((d) => d.message), song.tracks[0].events[0].values.phoneme_offsets], [[], [-0.03, 0.0105]]);
});
