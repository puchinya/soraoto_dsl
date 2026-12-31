// Typing and edits by hand on every published song, in turn. Going back gives every letter back.
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "../../engine/compiler/parser.ts";
import { ZERO } from "../../engine/compiler/ratio.ts";
import { Document } from "../src/core/document.ts";
import { Drums } from "../src/edit/drums.ts";
import { Notes } from "../src/edit/notes.ts";
import { putSong } from "../src/edit/settings.ts";
import { addTrack } from "../src/edit/structure.ts";
import { type Change, Refused, patch } from "../src/edit/text.ts";
import { sectionsOf, writtenPart } from "../src/edit/tree.ts";

const folder = new URL("../public/songs/", import.meta.url), EDITS = 90;
let seed = 1; const pick = <T>(list: readonly T[]) => list[(seed = (seed * 48271) % 2147483647) % list.length];
for (const name of readdirSync(folder).filter((f) => f.endsWith(".soraoto"))) {
  const first = readFileSync(new URL(name, folder), "utf8"), document = new Document(first), texts = [first];
  const tracks = [...first.matchAll(/^\s*track (\w+)/gm)].map((m) => m[1]);
  for (let n = 0; texts.length <= EDITS; n++) {
    assert(n < 5000, `${name}: too few edits are possible`);
    const source = document.text, { file } = parse(source), section = pick(sectionsOf(file)), track = pick(tracks), w = writtenPart(file, section.name.text, track), where = { section: section.name.text, track, bars: 1 };
    let changes: Change[];
    try {
      const kind = pick([0, 1, 2, 3, 4, 5, 6, 7]);
      if (kind === 0) {
        const at = source.indexOf("\n", pick([...Array(source.length).keys()]));
        if (at < 0) continue;
        // Letters typed at once are one step, and an edit by hand after them is another.
        for (const [i, letter] of [..." // typed"].entries()) document.dispatch({ changes: { from: at + i, insert: letter }, selection: { anchor: at + i + 1 }, userEvent: "input.type" });
        texts.push(document.text);
        changes = putSong(document.text, parse(document.text).file, "tempo", String(60 + (n % 100)));
        if (patch(document.text, changes) === document.text) changes = [{ from: 0, to: 0, text: "\n" }];
        document.change(changes);
        texts.push(document.text);
        continue;
      }
      if (kind === 1) changes = putSong(source, file, "tempo", String(60 + (n % 100)));
      else if (kind === 2) { if (texts.length % 10) continue; changes = addTrack(source, file, `New${n}`, "SoraotoSynth.ep_keys"); }
      else if (!w) continue;
      else if (w.pattern.lanes) { const drums = new Drums(source, file, where), lane = pick(drums.lanes), was = lane?.bars[0]; if (!was) continue; changes = drums.set(lane.name, 0, 0, was.cells[0] === "x" ? "X" : "x"); }
      else { const notes = new Notes(source, file, where), all = notes.list().filter((x) => x.pitches.length); if (!all.length) continue; const { at, pitches: [pitch] } = pick(all); changes = (kind === 3 ? notes.remove([{ at, pitch }]) : notes.move([{ at, pitch }], ZERO, 1)).changes(); }
    } catch (e) { if (e instanceof Refused) continue; throw e; }
    if (!changes.length || patch(source, changes) === source) continue;
    document.change(changes);
    texts.push(document.text);
  }
  for (let i = texts.length - 2; i >= 0; i--) { assert(document.undo()); assert(document.text === texts[i], `${name}: undo ${i}`); }
  assert(!document.canUndo && document.text === first);
  for (let i = 1; i < texts.length; i++) { assert(document.redo()); assert(document.text === texts[i], `${name}: redo ${i}`); }
}
console.log("PASS the way back gives every letter");
