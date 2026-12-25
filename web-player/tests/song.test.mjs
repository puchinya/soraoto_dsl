// What the page does with a text: compiling with imported plugins, places of mistakes, and what the screen shows.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { catalogEntry } from "../../engine/compiler/catalog.ts";
import { compile } from "../../engine/compiler/index.ts";
import { buildPlan } from "../../engine/compiler/plan.ts";
import { errorsOf, placeOf, songCompiler, viewOf } from "../src/js/song.mjs";

const json = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")), asked = [];
const make = songCompiler({
  compile, buildPlan, catalogEntry, catalog: json("build/engine/catalog.json"),
  async describe(uri) { asked.push(uri); if (!uri.includes("super-synth")) throw new Error("HTTP 404"); return json("wasm/plugins/dsp/super-synth/descriptor.json"); },
});

// The song that a new visitor sees
const app = readFileSync(new URL("../src/js/app.js", import.meta.url), "utf8"), first = await make(/DEFAULT_SOURCE=`([\s\S]*?)`;/.exec(app)[1]), view = viewOf(first);
assert.deepStrictEqual(first.diagnostics, []);
assert.deepStrictEqual([view.title, view.tempo, view.length, view.bars.length], ["First Song", 124, 32, 8]);
assert.deepStrictEqual(view.sections, [{ name: "Verse", bars: 4, start: 0, end: 16 }, { name: "Chorus", bars: 4, start: 16, end: 32 }]);
assert.deepStrictEqual(view.chords.slice(4, 6), [{ start: 16, duration: 4, symbol: "C" }, { start: 20, duration: 4, symbol: "G" }]);
assert.deepStrictEqual(view.tracks.map((t) => [t.name, t.sound]), [["Bass", "SuperSynth.pluck_bass"], ["Piano", "SuperSynth.concert_grand"], ["Drums", "DrumMachine.studio"]]);
assert.deepStrictEqual(view.tracks[2].events[0], { start: 16, duration: view.tracks[2].events[0].duration, drum: "Kick" });
assert.deepStrictEqual(view.channels.map((c) => c.kind), ["master"]);

// The same text gives the same result, and nothing of it stays.
const again = await make(/DEFAULT_SOURCE=`([\s\S]*?)`;/.exec(app)[1]);
assert.notStrictEqual(again.song, first.song);
assert.strictEqual(JSON.stringify(again.plan), JSON.stringify(first.plan));

// A pickup lies before the first bar. Hands on one instrument show whose it is.
const hands = viewOf(await make(`instrument Grand { sound: SuperSynth.concert_grand }
track Right { sound: Grand }
track Left { sound: Grand }
section A 1 { Right { @4 pickup { c5 } d5 e5 f5 g5 | } Left { @4 c3:4 | } }
arrangement { A*2 }`));
assert.deepStrictEqual([hands.length, hands.bars, hands.tracks.map((t) => [t.shared, t.events[0].start]), hands.sections.map((s) => s.name)], [9, [1, 5], [["Grand", 0], ["Grand", 1]], ["A", "A 2"]]);

// Imported plugins
const own = (settings, file = "super-synth") => `import plugin Mine from "../wasm/plugins/dsp/${file}/plugin.wasm"\ntrack A { sound: Mine${settings} }\nsection X 1 { A { c4:4 | } }`;
const mine = await make(own(" { master_gain: 0.4 }"));
assert.deepStrictEqual([mine.diagnostics, mine.sources], [[], [{ id: "A/instrument", module: "wasm/plugins/dsp/super-synth/plugin.wasm", params: { master_gain: 0.4 } }]]);
await make(own(""));
assert.strictEqual(asked.length, 1, "a plugin is described once");
const lost = await make(own("", "lost"));
assert(errorsOf(lost).length && lost.diagnostics[0].line === 2, JSON.stringify(lost.diagnostics));
await make(own("", "lost"));
assert.strictEqual(asked.length, 3, "a failed download is tried again");

// A mistake has its place, and the rest plays.
const text = `track A { sound: SuperSynth.ep_keys }
track B { sound: DrumMachine.studio }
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

// Only the text of the editor is kept between visits.
const keys = [...app.matchAll(/localStorage\.(?:getItem|setItem)\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
assert(keys.length && keys.every((k) => k === "soraotoDSL.source") && !/\bsessionStorage\b|\bindexedDB\b/i.test(app));
console.log("PASS compiling for the page");
