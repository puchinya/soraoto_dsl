// The colors of the editor.
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { type Kind, pieceAt } from "../src/core/highlight.ts";

function pieces(text: string) {
  const state = { depth: 0 }, out: [string, Kind][] = [];
  for (const line of text.split("\n")) for (let at = 0; at < line.length;) {
    const { end, kind } = pieceAt(line, at, state);
    assert(end > at && end <= line.length, `no way on from ${at} of ${line}`);
    if (kind) out.push([line.slice(at, end), kind]);
    at = end;
  }
  return out;
}

test("the words of a song", () => {
  assert.deepStrictEqual(pieces('title: "A // B" // end'), [["title", "property"], ['"A // B"', "string"], ["// end", "comment"]]);
  assert.deepStrictEqual(pieces("track Bass { gain: -8db }").map(([, k]) => k), ["keyword", "name", "property", "number"]);
  assert.deepStrictEqual(pieces("@16 c4:4 f#5' $riff").map(([w, k]) => [w, k]), [["@16", "mark"], ["c4", "note"], [":4", "mark"], ["f#5", "note"], ["'", "mark"], ["$riff", "variable"]]);
  assert.deepStrictEqual(pieces("chords { Am7 | G/B |").map(([w, k]) => [w, k]), [["chords", "keyword"], ["Am7", "chord"], ["G/B", "chord"]]);
  assert.deepStrictEqual(pieces("Kick: x...x..."), [["Kick", "property"], ["x...x...", "note"]]);
  assert.deepStrictEqual(pieces("a /* b /* c */\nd */ e4"), [["a", "name"], ["/* b /* c */", "comment"], ["d */", "comment"], ["e4", "note"]]);
});

test("every published song, and text that is no song", () => {
  const folder = new URL("../public/songs/", import.meta.url);
  for (const file of readdirSync(folder).filter((f) => f.endsWith(".soraoto"))) assert(pieces(readFileSync(new URL(file, folder), "utf8")).length > 200, file);
  pieces('"open 𝄞 \\ ??? 1.2.3 曲名: ä # /* never closed\n…');
});
