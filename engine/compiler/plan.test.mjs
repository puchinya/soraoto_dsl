// The plan of compiled songs, with the real descriptors of the effects and stand-ins for the instruments.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compile } from "./index.mjs";
import { buildPlan, drumPitch } from "./plan.mjs";

const effect = (id) => JSON.parse(readFileSync(new URL(`../crates/effects/${id}/descriptor.json`, import.meta.url)));
const float = (path, unit = "") => ({ path, type: "float", unit });
const INSTRUMENTS = {
  "synth.wasm": { name: "Synth", audio_buses: [], parameters: [float("cutoff", "hz"), float("level")] },
  "piano.wasm": { name: "Piano", audio_buses: [], parameters: [float("sustain_pedal"), float("sostenuto_pedal")] },
  "drums.wasm": { name: "Drums", audio_buses: [], parameters: [] },
};
const load = (module) => ({ module, descriptor: INSTRUMENTS[module] ?? effect(module.replace("builtin:soraoto/", "")) });
const choose = (track, drums) => ({ module: drums ? "drums.wasm" : "synth.wasm", preset: "auto" });

async function make(body, head = "tempo: 60bpm") {
  const song = compile(`import plugin Synth from "synth.wasm"\nimport plugin Grand from "piano.wasm"\nproject {\n version: 1\n ${head}\n meter: 4/4\n structure { A { bars: 1 } B { bars: 1 } }\n ${body}\n}`);
  assert.deepEqual(song.diagnostics.filter((d) => d.kind === "error").map((d) => d.message), []);
  const made = await buildPlan(song, { load, choose });
  return { ...made, channel: (name) => made.plan.channels[made.channels.indexOf(name)], edge: (from, to) => made.plan.edges.find((e) => e.from === made.channels.indexOf(from) && e.to === made.channels.indexOf(to)) };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const NOTES = "notes { @1: c4 @1: c4 }";

{ // Mixing values reach the engine as written, and nothing else is added.
  const { plan, sources, channel, edge } = await make(`track P { instrument: synth\n gain: -10db\n ${NOTES} }\n bus Hall { gain: -3db }
    routing { P -> Master\n P -> Hall { gain: -16db mode: pre_fader }\n Hall -> Master }`);
  near(channel("P").gain, -10); near(channel("Hall").gain, -3); near(channel("Master").gain, 0);
  const send = edge("P", "Hall");
  near(send.gain, -16); assert.equal(send.pre, true);
  assert.equal(edge("P", "Master").pre, false);
  assert.equal(sources.length, 1); assert.equal(sources[0].preset, "auto");
  assert.ok(plan.channels.every((c) => !c.inserts.length));
}
{ // A pedal the instrument has becomes its parameter. It goes down 50 ms late and up in time.
  const { plan } = await make(`track P { instrument { Grand { } }\n ${NOTES} }\n automation P.sustain {\n A: 1\n B: 0\n }`);
  assert.deepEqual(plan.plugins[0].automation.sustain_pedal.curves[0].map((k) => k.slice(0, 2)), [[0, 0], [0.05, 1], [4, 0]]);
  assert.deepEqual(plan.tracks[0].notes.map((n) => [n[0], n[1]]), [[0, 4], [4, 4]]);
}
{ // Other instruments hold their notes until the pedal comes up.
  const { plan } = await make("track P { instrument: synth\n notes { @4: c4 _ _ _ @1: c4 } }\n automation P.sustain {\n A: 1\n B: 0\n }");
  assert.deepEqual(plan.tracks[0].notes[0].slice(0, 3), [0, 4, 60]);
}
{ // A pedal left down comes up one beat after the last note.
  const { plan } = await make(`track P { instrument { Grand { } }\n control piano.sustain: 1.0\n ${NOTES} }`);
  assert.deepEqual(plan.plugins[0].automation.sustain_pedal.curves[0].at(-1).slice(0, 2), [9, 0]);
}
{ // Drums and notes in one track, and the General MIDI pitches.
  assert.deepEqual(["Kick", "Snare", "OpenHat", "HiHat", "Nothing"].map(drumPitch), [36, 38, 46, 42, null]);
}
{ // Everything that cannot be played is reported at once.
  const song = compile('project { version: 1\n tempo: 60bpm\n meter: 4/4\n structure { A { bars: 1 } }\n track P { instrument: synth\n effects { Nonsense { } Gain { nothing: 1 } }\n notes { @1: c4 } } }');
  await assert.rejects(buildPlan(song, { load, choose }), (e) => /no effect Nonsense/.test(e.message) && /no parameter nothing/.test(e.message));
}
{ // The name of a plugin stays when other parts of the song change, so that an edit does not replace it.
  const body = (more, level) => `${more} track P { instrument: synth\n effects { Reverb { mix: ${level} } EQ { frequency: 100hz } EQ { frequency: 200hz } }\n ${NOTES} notes { @4: Kick } }`;
  const ids = async (...args) => (await make(body(...args))).sources.map((s) => s.id);
  const before = await ids("", 0.2), after = await ids(`track N { instrument: synth\n ${NOTES} }`, 0.4);
  assert.equal(new Set(before).size, before.length);
  assert.deepEqual(after.filter((id) => !id.startsWith("N/")), before);
}
console.log("PASS plan of compiled songs");
