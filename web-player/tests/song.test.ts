// What the page does with a text: compiling with imported plugins, places of mistakes, and what the screen shows.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import type { Descriptor } from "../../engine/host/engine.ts";
import { descriptorOf } from "../../engine/host/descriptor.ts";
import { catalog } from "../scripts/songs.ts";
import { FIRST_SONG } from "./first-song.ts";
import { errorsOf, placeOf, songCompiler } from "../src/core/song.ts";
import { beatAt, lengthOf, placeAt, spanOf, tempoAt } from "../src/core/timing.ts";

const asked: string[] = [], descriptor: Descriptor = descriptorOf(new WebAssembly.Module(readFileSync(new URL("../../build/engine/soraoto-synth.wasm", import.meta.url))));
const make = songCompiler({ catalog, async describe(uri) { asked.push(uri); if (!uri.includes("soraoto-synth")) throw new Error("HTTP 404"); return descriptor; } });

// A song from its text to what plays
const first = await make(FIRST_SONG);
assert.deepStrictEqual(first.diagnostics, []);
assert.deepStrictEqual([first.song.title, tempoAt(first.song, 0), lengthOf(first.song), first.plan.length], ["First Song", 124, 32, 32]);
assert.deepStrictEqual(first.song.sections.map((s) => [s.name, s.bars, spanOf(first.song, s)]), [["Verse", 4, { from: 0, to: 16 }], ["Chorus", 4, { from: 16, to: 32 }]]);
assert.deepStrictEqual([first.song.tracks.map((t) => t.name), first.song.channels.map((c) => c.sound?.preset ?? c.kind)], [["Bass", "Piano", "Drums"], ["pluck_bass", "concert_grand", "studio", "master"]]);

// The same text gives the same result, and nothing of it stays.
const again = await make(FIRST_SONG);
assert.notStrictEqual(again.song, first.song);
assert.strictEqual(JSON.stringify(again.plan), JSON.stringify(first.plan));

// A track without an instrument is a mistake with a place, also when another track ducks to one of its drums.
for (const [drums, wrong] of [["sound: OldDrums.pop  effects { Gain { gain: -1db } }", "There is no instrument OldDrums"], ["gain: -3db", "Drums has no sound:, so it cannot play notes"]]) {
  const text = `track Bass { sound: SoraotoSynth.round_bass duck { Drums.Kick: -5db } }\ntrack Drums { ${drums} }\nsection A 1 { Bass { @1 c2 | } Drums { Kick: x...x...x...x... | } }\narrangement { A }`, found = errorsOf(await make(text)).find((d) => d.message.startsWith(wrong));
  assert.ok(found && found.line > 1, wrong);
}

// A pickup lies before the first bar.
const { song: hands } = await make(`instrument Grand { sound: SoraotoSynth.concert_grand }
track Right { sound: Grand }
track Left { sound: Grand }
section A 1 { Right { @4 pickup { c5 } d5 e5 f5 g5 | } Left { @4 c3:4 | } }
arrangement { A*2 }`);
assert.deepStrictEqual([lengthOf(hands), hands.sections.map((s) => spanOf(hands, s).from), placeAt(hands, 1), hands.tracks.map((t) => [t.shared, t.channel])], [9, [1, 5], { bar: 1, beat: 1 }, [[true, "Grand"], [true, "Grand"]]]);

// Imported plugins
const own = (settings: string, file = "soraoto-synth") => `import plugin Mine from "../wasm/plugins/dsp/${file}/plugin.wasm"\ntrack A { sound: Mine${settings} }\nsection X 1 { A { c4:4 | } }`;
const mine = await make(own(" { master_gain: 0.4 }"));
assert.deepStrictEqual([mine.diagnostics, mine.sources], [[], [{ id: "A/instrument", module: "wasm/plugins/dsp/soraoto-synth/plugin.wasm", params: { master_gain: 0.4 } }]]);
await make(own(""));
assert.strictEqual(asked.length, 1, "a plugin is described once");
const lost = await make(own("", "lost"));
assert(errorsOf(lost).length && lost.diagnostics[0].line === 2, JSON.stringify(lost.diagnostics));
await make(own("", "lost"));
assert.strictEqual(asked.length, 3, "a failed download is tried again");

// A bar and a beat lead to their place, also after another meter and in the bar before the first.
const meters = (await make("meter: 4/4\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 2 { A { _ | _ | } }\nsection Y 2 { meter: 6/8  A { _ | _ | } }")).song;
assert.deepStrictEqual([[1, 1], [2, 3], [3, 1], [4, 4]].map(([bar, beat]) => beatAt(meters, bar, beat)), [0, 6, 8, 12.5]);
for (const at of [0, 5, 8, 9.5, 13.5]) { const p = placeAt(meters, at); assert.strictEqual(beatAt(meters, p.bar, p.beat), at); }
assert.deepStrictEqual([beatAt(meters, 0, 1), beatAt(meters, 2, 9), beatAt(meters, 99) < lengthOf(meters)], [0, 7, true]);

// A mistake has its place, and the rest plays.
const text = `track A { sound: SoraotoSynth.ep_keys }
track B { sound: SoraotoDrums.studio }
section X 1 {
  A { @4 c4 h d e | }
  B { @16 Kick: x...x...x...x... | }
}`;
const wrong = await make(text);
assert.deepStrictEqual(errorsOf(wrong).map((d) => [d.line, d.column]), [[4, 13]]);
assert(wrong.plan.tracks.some((t) => t.id === "B" && t.notes.length === 4), "the drums play on");
// So has what the engine cannot play.
const unknown = await make(text.replace(" h ", " ").replace("c4 d e", "c4 d e f").replace("Kick:", "Gong:"));
assert.deepStrictEqual(errorsOf(unknown).map((d) => [d.line, /Gong/.test(d.message)]), Array(4).fill([5, true]).slice(0, errorsOf(unknown).length));
assert(errorsOf(unknown).length);
assert.deepStrictEqual(placeOf("a\n𝄞x", 4), { line: 2, column: 2 });

console.log("PASS compiling for the page");
