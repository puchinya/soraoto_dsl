// Tracks that play one instrument: the compiled song, what is rejected, and the MIDI file.
import assert from "node:assert/strict";
import { compile } from "./index.mjs";
import { buildType1, PPQ } from "./midi.mjs";

const song = ({ grand = "gain: -6db", right = "", left = "", rest = "" } = {}) => compile(`
import plugin SuperSynth from "x.wasm"
project {
  tempo: 120bpm
  meter: 4/4
  structure { A { bars: 1 } B { bars: 1 } }
  instrument Grand { SuperSynth { preset: concert_grand } ${grand} }
  track Right { instrument -> Grand ${right || "A { notes { @4: c4 e4 g4 e4, } }"} }
  track Left { instrument -> Grand ${left || "control piano.sustain: 1.0\n A { notes { @1: [c3 +7], } }"} }
  track Flute { instrument: flute
 gain: -3db
 A { notes { @1: c5, } } }
  bus Hall { }
  ${rest}
}`);
const errors = (s) => s.diagnostics.filter((d) => d.kind === "error").map((d) => d.message);
const edges = (s) => s.audioGraph.edges.map((e) => `${e.from} ${e.kind} ${e.to}`).sort();

/** Notes `[track, channel, key, start, end, velocity]` and controls `[track, channel, cc, value, tick]` of a file. */
function midi(s) {
  const b = buildType1(s), notes = [], controls = [], programs = [];
  let at = 14, track = 0;
  while (at < b.length) {
    const end = at + 8 + ((b[at + 4] << 24) | (b[at + 5] << 16) | (b[at + 6] << 8) | b[at + 7]), open = new Map();
    let p = at + 8, tick = 0;
    const vlq = () => { let v = 0, x; do { x = b[p++]; v = v * 128 + (x & 127); } while (x & 128); return v; };
    while (p < end) {
      tick += vlq();
      const status = b[p++], kind = status >> 4, channel = status & 15;
      if (status === 0xff) { p++; const n = vlq(); p += n; continue; }
      const x = b[p++], y = kind === 12 ? 0 : b[p++];
      if (kind === 9) { const n = [track, channel, x, tick, null, y]; assert(!open.has(x)); open.set(x, n); notes.push(n); }
      else if (kind === 8) { open.get(x)[4] = tick; open.delete(x); }
      else if (kind === 11) controls.push([track, channel, x, y, tick]);
      else if (kind === 12) programs.push([track, channel]);
    }
    assert.equal(open.size, 0);
    at = end; track++;
  }
  return { notes, controls, programs };
}

// One instrument, two hands.
let s = song();
assert.deepEqual(errors(s), []);
assert.equal(s.instruments.length, 1);
const [grand] = s.instruments;
assert.equal(grand.instrumentDescriptor.params.preset.value, "concert_grand");
assert(Math.abs(grand.gain - 10 ** (-6 / 20)) < 1e-9 && grand.pan === 0 && grand.sameKey === "merge");
assert.deepEqual(s.tracks.map((t) => [t.name, t.sharedInstrument]), [["Right", "Grand"], ["Left", "Grand"], ["Flute", undefined]]);
assert(s.tracks[0].instrumentDescriptor === null);
assert.deepEqual(s.tracks[1].controls.map((c) => [c.target, c.time, c.value]), [["sustain", 0, 1]]);
assert(s.events.every((e) => e.type === "note") && s.events.length === 6);
assert.deepEqual(edges(s), ["Flute audio Master", "Grand audio Master", "Hall audio Master", "Left event Grand", "Right event Grand"]);
assert.equal(s.resolvedProjectIR.instruments, s.instruments);

// Routes, sends, effects and automation belong to the instrument.
s = song({ grand: "gain: -3db pan: 0.2 effects { Sidechain { source: Flute } }", rest: "routing { Grand -> Hall\n Grand -> Hall { gain: -12db mode: pre_fader } }\n automation Grand.instrument.cutoff { A: 500hz }\n automation Right.sostenuto { B: 1 }" });
assert.deepEqual(errors(s), []);
assert.deepEqual(edges(s), ["Grand audio Hall", "Grand send Hall", "Left event Grand", "Right event Grand"]);
assert.equal(s.instruments[0].pan, .2);
assert.deepEqual(s.instruments[0].timelineAutomation.map((a) => [a.target, a.points[0].value]), [["instrument.cutoff", 500]]);
assert.deepEqual(s.audioGraph.sidechains.map((x) => [x.from, x.to]), [["Flute", "Grand"]]);
assert.deepEqual(s.tracks[0].controls.map((c) => [c.target, c.time, c.value]), [["sostenuto", 4, 1]]);
// A send alone keeps the default route.
assert(edges(song({ rest: "routing { Grand -> Hall { mode: pre_fader } }" })).includes("Grand audio Master"));

// Pedals inside notes and sections.
s = song({ left: "B { control piano.half_pedal: 0.4\n notes { @2: control piano.sustain: 1 c3 control piano.sustain: 0 d3, } }" });
assert.deepEqual(errors(s), []);
assert.deepEqual(s.tracks[1].controls.map((c) => [c.target, c.time, c.value]).sort((a, b) => a[1] - b[1] || a[2] - b[2]), [["half_pedal", 4, .4], ["sustain", 4, 1], ["sustain", 6, 0]]);
assert.deepEqual(s.tracks[1].events.map((e) => e.time), [4, 6]);

// Default of same_key.
for (const [plugin, more, want] of [["SuperSynth { preset: ep_bell }", "", "merge"], ["SuperSynth { preset: strings_wide }", "", "independent"], ["Piano { }", "", "merge"], ["SuperSynth { preset: concert_grand }", "same_key: independent", "independent"]]) {
  const x = compile(`project { instrument I { ${plugin} ${more} } track T { instrument -> I notes { @4: c4, } } }`);
  assert.deepEqual([errors(x), x.instruments[0].sameKey], [[], want]);
}

// What is rejected.
const notes = "notes { @4: c4, }";
for (const [parts, message] of [
  [{ right: `gain: -3db\n ${notes}` }, /Right: gain belongs/],
  [{ right: `pan: 0.1\n ${notes}` }, /Right: pan belongs/],
  [{ right: `effects { Reverb { } } ${notes}` }, /Right: effects belongs/],
  [{ right: `stereo { width: 1 } ${notes}` }, /Right: stereo belongs/],
  [{ right: `instrument: piano\n ${notes}` }, /Right: only one instrument/],
  [{ right: `instrument { SuperSynth { } } ${notes}` }, /Right: only one instrument/],
  [{ right: `clip X { file: "a.wav" } ${notes}` }, /Right: .*audio clips/],
  [{ right: `control piano.sustain: 2\n ${notes}` }, /must be 0\.\.1/],
  [{ right: `cc { 74 "0:1 1:2" } ${notes}` }, /Right: CC 74 acts on the whole/],
  [{ grand: "volume: 1" }, /Grand: unknown field volume/],
  [{ grand: "SuperSynth { }" }, /Grand: needs exactly one plugin/],
  [{ grand: "same_key: both" }, /same_key must be/],
  [{ rest: "automation Right.gain { A: -3db }" }, /Right: gain acts on the whole instrument; write Grand\.gain/],
  [{ rest: "automation Right.instrument.cutoff { A: 1khz }" }, /write Grand\.instrument\.cutoff/],
  [{ rest: "automation Grand.sustain { A: 1 }" }, /write sustain in a track/],
  [{ rest: "modulation Left.instrument.cutoff { lfo { amount: 1 } }" }, /write Grand\.instrument\.cutoff/],
  [{ rest: "routing { Right -> Hall }" }, /Right points to an instrument/],
  [{ rest: "routing { Right -> Hall { mode: pre_fader } }" }, /Right points to an instrument/],
  [{ rest: "routing { Flute -> Grand }" }, /an instrument takes no sound/],
  [{ rest: "track Bass { effects { Sidechain { source: Left } } notes { @4: c2, } }" }, /Left points to an instrument/],
  [{ rest: "render Stems { tracks: [Right, Flute] }" }, /Render Stems: Right points/],
  [{ rest: "instrument Flute { SuperSynth { } }" }, /Flute: the name is already in use/],
  [{ rest: "instrument { SuperSynth { } }" }, /needs a name/],
  [{ rest: `track T { instrument -> Nobody ${notes} }` }, /unknown instrument Nobody/],
  [{ rest: `track T { instrument Own { SuperSynth { } } ${notes} }` }, /declared outside/],
]) assert(errors(song(parts)).some((m) => message.test(m)), `${message}: ${JSON.stringify(errors(song(parts)))}`);

// MIDI: one channel for both hands, set up once, with the pedals of both.
let m = midi(song({
  right: "A { notes { @4: c4 _ e4 e4, } }\n B { control piano.sustain: 1\n notes { @1: g4, } }",
  left: "A { notes { control piano.sustain: 1 @2: !0.5: c4 control piano.sustain: 0 d4, } }",
}));
const channelOf = (t) => m.notes.find((n) => n[0] === t)[1];
assert.equal(channelOf(1), channelOf(2));
assert.notEqual(channelOf(1), channelOf(3));
assert.deepEqual(m.programs, [[1, 0], [3, 1]]);
assert.deepEqual(m.controls.filter((c) => c[2] === 64), [[1, 0, 64, 127, 0], [1, 0, 64, 0, 2 * PPQ], [1, 0, 64, 127, 4 * PPQ]]);
assert.deepEqual(m.controls.filter((c) => c[2] === 7).map((c) => [c[0], c[3]]), [[1, 50], [3, 71]]);
// c4 of both hands is one note, with the louder velocity and the later end.
assert.deepEqual(m.notes.filter((n) => n[2] === 60).map((n) => [n[0], n[3], n[4], n[5]]), [[1, 0, 2 * PPQ, 102]]);

// A key struck while the other hand holds it.
const again = { right: "A { notes { @4: _ c4 _ _, } }", left: "A { notes { @1: c4, } }" };
m = midi(song(again));
assert.deepEqual(m.notes.filter((n) => n[2] === 60).map((n) => [n[0], n[3], n[4]]), [[1, PPQ, 4 * PPQ], [2, 0, PPQ - 1]]);
// Independent notes and bent tracks get their own channel, each with the pedals.
m = midi(song({ ...again, grand: "same_key: independent" }));
assert.notEqual(channelOf(1), channelOf(2));
assert.deepEqual(m.notes.filter((n) => n[2] === 60).map((n) => [n[0], n[3], n[4]]), [[1, PPQ, 2 * PPQ], [2, 0, 4 * PPQ]]);
m = midi(song({ right: 'pitch_bend { curve "0:0 1:1" } A { notes { @1: c5, } }' }));
assert.notEqual(channelOf(1), channelOf(2));
assert.deepEqual(m.controls.filter((c) => c[2] === 64).map((c) => c.slice(0, 2)), [[1, channelOf(1)], [2, channelOf(2)]]);
console.log("PASS shared instrument");
