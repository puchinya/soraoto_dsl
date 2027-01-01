// What the editor offers while somebody writes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { pluginIds } from "../src/core/complete.ts";

const offer = pluginIds(() => [{ id: "soraoto.dsp.diff-singer", name: "DiffSinger" }]), at = (doc: string) => offer(new CompletionContext(EditorState.create({ doc }), doc.length, false));

test("the IDs of plugins come after from", () => {
  for (const typed of ["", "sor", "soraoto.dsp.diff-"]) { const text = `title: "A"\nimport plugin 歌 from ${typed}`, got = at(text)!; assert.equal(got.from, text.length - typed.length); assert.deepEqual(got.options, [{ label: "soraoto.dsp.diff-singer", detail: "DiffSinger" }]); }
});
test("nothing comes anywhere else", () => {
  for (const text of ["import plugin A fro", "import plugin A from", 'import plugin A from "./Plu', 'import "a', "// import plugin A from ", "import plugin A from a.b track"]) assert.equal(at(text), null, text);
});
