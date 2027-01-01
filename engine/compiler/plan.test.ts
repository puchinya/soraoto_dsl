// The plan of compiled songs, value by value.
import assert from "node:assert/strict";
import type { Curve, Key } from "../host/types.ts";
import { makeCatalog } from "../build-catalog.ts";
import { compile } from "./index.ts";
import { buildPlan, valueOf, withTaps, withTapsAt } from "./plan.ts";

const catalog = makeCatalog();
const read = (source: string) => {
  const { song, diagnostics } = compile(source, { catalog });
  assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), []);
  return { source, ...buildPlan(song, Object.values(catalog)) };
};
function make(source: string) {
  const made = read(source), { plan, sources, problems } = made;
  assert.deepEqual(problems.filter((p) => p.severity === "error"), []);
  const at = (name: string) => plan.channels.findIndex((c) => c.id === name), plugin = (id: string) => sources.findIndex((s) => s.id === id);
  return {
    ...made, at, plugin, channel: (name: string) => plan.channels[at(name)], track: (id: string) => plan.tracks.find((t) => t.id === id)!,
    edge: (from: string, to: string) => plan.edges.find((e) => e.from === at(from) && e.to === at(to)), automation: (id: string) => plan.plugins[plugin(id)].automation ?? {},
  };
}
/** Beat and value of the keys. */
const keys = (c: Curve | undefined) => (c as Key[]).map((k) => [Math.round(k[0] * 1e6) / 1e6, typeof k[1] === "number" ? Math.round(k[1] * 1e6) / 1e6 : k[1]]);
const near = (a: unknown, b: number) => assert.ok(Math.abs(Number(a) - b) < 1e-9, `${a} is not ${b}`);
const NOTES = "@1 c4 | c4 |";

{ // Phonemes that move reach only an instrument that can move them.
  const own = { ...catalog, SoraotoSynth: { ...catalog.SoraotoSynth, phonemes: true } }, source = `track V { sound: SoraotoSynth.vocal_ah performance: vocal }\nsection A 1 { V { @4 c4{ phoneme_offsets: [-30ms, 10ms] } d{ phoneme_offsets: [0ms] } e{ lyric: "la" phoneme_offsets: [5ms] } f | } }`;
  const plan = (c: typeof catalog) => { const { song } = compile(source, { catalog: c }); return buildPlan(song, Object.values(c)); }, [can, cannot] = [plan(own), plan(catalog)];
  assert.deepEqual(can.plan.tracks[0].notes.map((n) => [n[7]?.[4] ?? n[7], n[8]]), [[null, [-0.03, 0.01]], [undefined, undefined], ["la", [0.005]], [undefined, undefined]]);
  assert.deepEqual(can.problems, []);
  assert.deepEqual(cannot.plan.tracks[0].notes.map((n) => n.length), [7, 7, 8, 7]);
  assert.deepEqual(cannot.problems.map((p) => [p.severity, /phoneme_offsets does nothing/.test(p.message)]), [["warning", true]]);
}

{ // Mixing values reach the engine as written, and nothing else is added.
  const { plan, sources, channel, edge, at } = make(`tempo: 60
    track P { sound: SoraotoSynth.ep_keys gain: -10db pan: 0.25 balance: -0.5 width: 0.8 send { Hall: -16db pre Echo: -3db } }
    bus Hall { gain: -3db }
    bus Echo { mute: true }
    section A 2 { P { ${NOTES} } }`);
  assert.equal(channel("P").gain, -10); near(channel("P").balance, -0.25); assert.equal(channel("P").width, 0.8);
  assert.equal(channel("Hall").gain, -3); assert.equal(channel("Echo").gain, -200); assert.equal(channel("master").gain, 0);
  assert.deepEqual([edge("P", "Hall")!.gain, edge("P", "Hall")!.pre, edge("P", "Echo")!.gain, edge("P", "Echo")!.pre], [-16, true, -3, false]);
  assert.ok(edge("P", "master")); assert.ok(edge("Hall", "master")); assert.equal(plan.master, at("master")); assert.equal(plan.edges.length, 5);
  assert.deepEqual(sources.map((s) => [s.id, s.module]), [["P/instrument", "soraoto-synth"]]);
  assert.deepEqual(sources[0].params, catalog.SoraotoSynth.presets.ep_keys);
  assert.ok(plan.channels.every((c) => !c.inserts!.length));
  assert.deepEqual(plan.tempo, [[0, null, 60, 60, 0]]); assert.equal(plan.length, 8);
}
{ // Outputs of an instrument go past its channel, but not past its mute. A lane that only ducks has none.
  const made = make(`track Drums { sound: SoraotoDrums gain: -6db outputs { snare: Kit kick: Kicks } } bus Kicks { } group Kit { track P { sound: SoraotoSynth.ep_keys duck { Drums.Kick: -6db } } }
    section A 1 { P { @1 c4 | } Drums { @4 Kick: x... | } } section B 1 { P { @1 c4 | } Drums { @4 Kick: x... | } Drums.mute { true } } arrangement { A B }`), { plan, at, plugin } = made, split = plan.edges.filter((e) => e.output !== undefined);
  assert.deepEqual(split.map((e) => [e.id, e.from, e.output, e.to]), [["Drums.snare->Kit", at("Drums"), 4, at("Kit")], ["Drums.kick->Kicks", at("Drums"), 3, at("Kicks")]]);
  assert.deepEqual(keys(split[0].gain).filter(([b]) => b === 0 || b === 4).map((k) => k[1]).filter((v, i, all) => v !== all[i - 1]), [0, -200]);
  assert.deepEqual([plan.plugins[plugin("Drums/instrument")].outputs, plan.plugins[plugin("Drums.Kick/instrument")].outputs], [[3, 4], undefined]);
}
{ // Stems follow the mutes of the song wherever they are taken.
  const made = make(`track P { sound: SoraotoSynth.ep_keys } bus Echo { mute: true gain: -3db }
    section A 1 { P { @1 c4 | } } section B 1 { P { @1 c4 | } P.mute { true } } arrangement { A B }`), before = withTaps(made, ["Echo", "P"], "pre_fader").taps!, after = withTaps(made, ["P"], "post_fader").taps!;
  assert.deepEqual([before[0], before[1].from, before[1].at, keys(before[1].gain).at(0), keys(before[1].gain).some(([b, v]) => b === 4 && v === -200)], [{ from: made.at("Echo"), at: 1, gain: -200 }, made.at("P"), 1, [0, 0], true]);
  assert.deepEqual(after, [{ from: made.at("P"), at: 2, gain: 0 }]); assert.equal(made.plan.taps, undefined);
  assert.deepEqual(withTapsAt(made, [{ name: "P", tap: 1 }]).taps, [{ from: made.at("P"), at: 3, insert: 1, gain: withTaps(made, ["P"], "pre_fader").taps![0].gain }]);
}
{ // Groups carry their members, and the effects keep their order.
  const { channel, edge, sources } = make(`group Band { gain: -2db effects { EQ { band1_enabled: true } Compressor { } EQ { } }
    group Inner { track A { sound: SoraotoSynth.ep_keys } } track B { sound: SoraotoSynth.ep_keys } }
    section S 1 { A { @1 c4 | } B { @1 e4 | } }`);
  assert.ok(edge("A", "Inner") && edge("Inner", "Band") && edge("B", "Band") && edge("Band", "master") && !edge("A", "master"));
  assert.deepEqual(channel("Band").inserts!.map((i) => sources[i].id), ["Band/EQ#0", "Band/Compressor#0", "Band/EQ#1"]);
}
{ // Curves of a section. Outside of them the written value holds, and the last one stays to the end of the tail.
  const { channel, automation, edge } = make(`track P { sound: SoraotoSynth.ep_keys gain: -6db pan: 0.5 effects { Reverb { mix: 0.3 } } send { Hall: -12db } }
    bus Hall { }
    section A 1 { P { @1 c4 | } }
    section B 1 { P { @1 c4 | } P.gain { -6db -> 0db } P.effects.Reverb.mix { 0.5 } P.send.Hall { -20db -> -10db } P.mute { true } }
    section C 1 { P { @1 c4 | } P.sound.master_gain { 0.2 -> 0.1 } }
    arrangement { A B C }`);
  assert.deepEqual(keys(channel("P").gain).filter(([b]) => Number(b) < 4 || Number(b) >= 8), [[0, -6], [8, -200], [8, -6]]);
  assert.ok((channel("P").gain as Key[]).filter((k) => k[0] >= 4 && k[0] < 8).every((k) => k[1] === -200 || k[1] === -6 && k[0] === 4));
  assert.deepEqual(keys(automation("P/Reverb#0").mix.curves[0]), [[0, 0.3], [4, 0.5], [8, 0.3]]);
  assert.deepEqual(edge("P", "Hall")!.gain, [[0, -12, 0], [4, -20, 1], [8, -10, 0], [8, -12, 0]]);
  assert.deepEqual(keys(automation("P/instrument").master_gain.curves[0]).slice(-2), [[8, 0.2], [12, 0.1]]);
}
{ // `duck` listens to a track, or to one lane through an instrument that nothing else hears.
  const { plan, sources, channel, plugin, at, track, tracks } = make(`tempo: 120
    track Drums { sound: SoraotoDrums.pop gain: -4db effects { Compressor { } } }
    track Bass { sound: SoraotoSynth.ep_keys effects { EQ { } } duck { Drums.Kick: -6db { attack: 3ms release: 190ms } Drums: -2db } }
    section A 1 { Drums { @8 Kick: x...x... | Hat: o.x..... | } Bass { @1 c2 | } }`);
  assert.deepEqual(channel("Bass").inserts!.map((i) => sources[i].id), ["Bass/EQ#0", "Bass/Sidechain#0", "Bass/Sidechain#1"]);
  const { amount, attack, release } = sources[plugin("Bass/Sidechain#0")].params;
  assert.deepEqual([amount, attack, release], [-6, 0.003, 0.19]);
  assert.deepEqual(plan.edges.filter((e) => e.sidechain).map((e) => [e.from, e.sidechain]), [[at("Drums.Kick"), [plugin("Bass/Sidechain#0"), 2]], [at("Drums"), [plugin("Bass/Sidechain#1"), 2]]]);
  assert.ok(!plan.edges.some((e) => e.from === at("Drums.Kick") && e.to !== undefined), "the lane alone must not reach the mix");
  assert.deepEqual([channel("Drums.Kick").gain, sources[channel("Drums.Kick").inserts![0]].id], [-4, "Drums.Kick/Compressor#0"]);
  assert.deepEqual(track("Drums.Kick").notes.map((n) => [n[0], n[2]]), [[0, 36], [2, 36]]);
  assert.deepEqual(track("Drums").notes.map((n) => [n[0], n[2]]), [[0, 36], [0, 46], [1, 42], [2, 36]]);
  assert.deepEqual(tracks, ["Drums", "Bass", "Drums"]);
}
{ // Two hands share one instrument: one plugin, one channel, the highest pedal, and one physical key for each pitch.
  const both = (more = "") => make(`tempo: 60
    instrument Grand { sound: SoraotoSynth.concert_grand gain: -6db ${more} send { Hall: -12db } }
    track Right { sound: Grand } track Left { sound: Grand } bus Hall { }
    section Verse 2 { Right { @1 c5 | c5 | } Left { @1 c5 | c3 | } Left.sustain { 1 | 0 | } Right.sustain { 0 | 1 | } }`), { plan, sources, channel, automation, edge, plugin } = both();
  assert.deepEqual(sources.map((s) => s.id), ["Grand/instrument"]);
  assert.deepEqual(plan.channels.map((c) => c.id), ["Grand", "Hall", "master"]);
  assert.deepEqual([channel("Grand").gain, edge("Grand", "Hall")!.gain], [-6, -12]);
  assert.deepEqual(plan.tracks.map((t) => [t.id, t.instrument, t.channel]), [["Right", plugin("Grand/instrument"), undefined], ["Left", plugin("Grand/instrument"), undefined]]);
  assert.deepEqual(automation("Grand/instrument").sustain_pedal.curves.map(keys), [[[0, 0], [4.05, 1], [8, 0]], [[0, 0], [0.05, 1], [4, 0]]]);
  assert.equal(plan.plugins[0].merge, true); assert.equal(both("same_key: independent").plan.plugins[0].merge, undefined);
}
{ // An instrument without a pedal holds its notes until the pedal comes up.
  const { track, problems } = make("track P { sound: SoraotoDrums.pop }\nsection A 2 { P { @4 c4 _ _ _ | @1 c4 | } P.sustain { 1 | 0 | } P.una_corda { 1 | } }");
  assert.deepEqual(track("P").notes.map((n) => n.slice(0, 3)), [[0, 4, 60], [4, 4, 60]]);
  assert.deepEqual(problems.map((p) => [p.severity, /una_corda/.test(p.message)]), [["warning", true]]);
}
{ // Expressions belong to one note, and a bend is drawn along it.
  const { track } = make("tuning: 220hz\ntrack P { sound: SoraotoSynth.ep_keys }\nlet up = curve { 0st -> 2st }\nsection A 1 { P { @2 c4{ expression: 0.5 pan: -1 } d4{ pitch_curve: $up } | } }"), [a, b] = track("P").notes;
  assert.equal(a[2], 48); assert.deepEqual(a[6], [[0, 4, 0.5], [0, 5, -1]]);
  assert.deepEqual([b[6][0], b[6].at(-1)], [[0, 1, 0], [2, 1, 2]]); assert.ok(b[6].length > 100);
}
{ // The pickup is a short bar before the first one.
  const { plan, track } = make("meter: 3/4\ntrack P { sound: SoraotoSynth.ep_keys }\nsection A 2 { P { pickup { @4 g4 } @2d c5 | c5 | } }");
  assert.deepEqual(plan.meter, [[0, 3, 4], [1, 3, 4]]); assert.deepEqual(track("P").notes.map((n) => n[0]), [0, 1, 4]);
  assert.equal(plan.tempo[0][0], 0); assert.equal(plan.length, 7);
}
{ // Tempo ramps, and lengths that follow them.
  const { plan, automation, sources, plugin } = make(`tempo: 60
    track P { sound: SoraotoSynth.ep_keys effects { StereoDelay { time: 1/8 } } }
    section A 1 { P { @1 c4 | } } section B 1 { P { @1 c4 | } tempo { 60 -> 120 } }`);
  assert.deepEqual(plan.tempo, [[0, 4, 60, 60, 0], [4, 8, 60, 120, 1], [8, null, 120, 120, 0]]);
  const curve = automation("P/StereoDelay#0").time.curves[0] as Key[];
  assert.deepEqual([curve[0], curve.at(-1)], [[0, 0.5, 0], [8, 0.25, 0]]); assert.equal(sources[plugin("P/StereoDelay#0")].params.time, undefined);
}
{ // One turn of a moving effect may be a length too.
  for (const name of ["Flanger", "Phaser", "Tremolo", "AutoFilter"]) {
    const { sources, plugin } = make(`tempo: 90\ntrack P { sound: SoraotoSynth.ep_keys effects { ${name} { cycle: 1/2 } } }\nsection A 1 { P { @1 c4 | } }`);
    assert.equal(sources[plugin(`P/${name}#0`)].params.cycle, 120 / 90);
  }
}
{ // LFOs that the engine has, and those it gets as a curve.
  const lfo = (settings: string, more = "") => make(`tempo: 60\ntrack P { sound: SoraotoSynth.ep_keys { filter_cutoff: 1000hz } modulate { sound.filter_cutoff: 500hz { ${settings} } } }\nsection A 1 { P { @1 c4 | } ${more} }`).automation("P/instrument").filter_cutoff;
  assert.deepEqual(lfo("lfo: sine rate: 1/4"), { curves: [1000], lfo: [0, 1, 500, false] });
  assert.deepEqual(lfo("lfo: sine rate: 2hz phase: 0.5").lfo, [0, 0.5, -500, false]);
  assert.deepEqual(lfo("lfo: square rate: 1/4").lfo, [2, 1, -500, false]);
  assert.deepEqual(keys(lfo("lfo: triangle rate: 1/1").curves[0]), [[0, 500], [2, 1500], [4, 500], [6, 1500]]);
  assert.deepEqual(keys(lfo("lfo: saw rate: 1/2 phase: 0.5").curves[0]), [[0, 1000], [1, 1500], [1, 500], [3, 1500], [3, 500], [5, 1500], [5, 500]]);
  const held = keys(lfo("lfo: sample_hold rate: 1/2 seed: 3").curves[0]).map((k) => k[1]);
  assert.ok(held[0] === held[1] && held[1] !== held[2] && held[2] === held[3]);
  // A rate in hertz keeps its speed while the tempo changes: 2.77 s of a ramp have five turns.
  const c = lfo("lfo: square rate: 1hz", "tempo { 60 -> 120 }").curves[0] as Key[], turns = c.filter((k, i) => i && k[0] < 4 && k[0] === c[i - 1][0]).map((k) => k[0]);
  assert.ok(turns.length === 5 && turns[1] - turns[0] < turns[4] - turns[3], JSON.stringify(turns));
}
{ // An LFO moves an effect as well.
  const { automation, problems } = make(`tempo: 60\ntrack P { sound: SoraotoSynth.ep_keys effects { Delay { mix: 0.3 } } modulate { effects.Delay.mix: 0.2 { lfo: sine rate: 1/4 } } }\nsection A 1 { P { @1 c4 | } }`);
  assert.deepEqual(problems, []); assert.deepEqual(automation("P/Delay#0").mix, { curves: [0.3], lfo: [0, 1, 0.2, false] });
}
{ // An envelope goes along the notes: 1 beat is 1 s here.
  const song = (envelope: string, notes: string, more = "") => make(`tempo: 60\ntrack P { sound: SoraotoSynth.ep_keys { filter_cutoff: 1000hz } modulate { sound.filter_cutoff: 500hz { envelope { ${envelope} } } } }\nsection A 2 { P { ${notes} } ${more} }`), of = (envelope: string, notes: string, more = "") => song(envelope, notes, more).automation("P/instrument").filter_cutoff;
  const usual = "attack: 500ms decay: 1s sustain: 0.5 release: 1s", at = (notes: string, ...beats: number[]) => beats.map((b) => Math.round(valueOf(of(usual, notes).curves[0], b) * 1e6) / 1e6);
  assert.deepEqual(of(usual, "@4 _ c4:2 _ | _:4 |"), { curves: [[[0, 1000, 1], [1, 1000, 1], [1.5, 1500, 1], [2.5, 1250, 1], [3, 1250, 1], [4, 1000, 1]]] });
  // Attack from 0, straight to 1, straight to the level, held, and straight down.
  assert.deepEqual(at("@4 _ c4:2 _ | _:4 |", 0.5, 1.25, 1.5, 2, 2.5, 2.9, 3.5, 4, 6), [1000, 1250, 1500, 1375, 1250, 1250, 1125, 1000, 1000]);
  // A second note while one sounds starts again from where the envelope is, and only the end of the last one releases it.
  assert.deepEqual(at("voice a { @4 c4:3 _ | _:4 | } voice b { @4 _:2 e4:2 | _:4 | }", 2, 2.25, 2.5, 3, 3.5, 4, 4.5), [1250, 1375, 1500, 1375, 1250, 1250, 1125]);
  // A note in the release, and one that ends in the attack.
  assert.deepEqual(at("@8 c4:4 _ e4:3 | _:8 |", 2, 2.5, 2.75, 3, 4), [1250, 1125, 1312.5, 1500, 1250]);
  assert.deepEqual(at("@16 c4 _:15 | _:16 |", 0.25, 0.75, 1.25), [1250, 1125, 1000]);
  // Notes of one chord start it once, and one right after another starts it again without a release.
  assert.deepEqual(at("@4 [c4 e4 g4]:2 _:2 | _:4 |", 0.5, 1.5, 2.5), [1500, 1250, 1125]); assert.deepEqual(at("@2 c4 d4 | _ _ |", 2, 2.25, 2.5), [1250, 1375, 1500]);
  // `single`: a note while another sounds, or right after it, goes on. One after a rest starts, also in the release.
  const joined = (notes: string, ...beats: number[]) => beats.map((b) => Math.round(valueOf(of(`${usual} trigger: single`, notes).curves[0], b) * 1e6) / 1e6), overlap = "voice a { @4 c4:3 _ | _:4 | } voice b { @4 _:2 e4:2 | _:4 | }";
  assert.deepEqual(joined(overlap, 0.5, 1.5, 2, 2.5, 3, 4, 4.5), [1500, 1250, 1250, 1250, 1250, 1250, 1125]);
  assert.deepEqual(joined("@2 c4 d4 | _ _ |", 0.5, 2, 2.5, 4, 4.5), [1500, 1250, 1250, 1250, 1125]);
  assert.deepEqual(joined("@8 c4 d4 e4 f4 _:4 | _:8 |", 0.25, 0.5, 1, 1.5, 2), [1250, 1500, 1375, 1250, 1250]);
  assert.deepEqual(joined("@8 c4:4 _ e4:3 | _:8 |", 2, 2.5, 2.75, 3, 4), [1250, 1125, 1312.5, 1500, 1250]);
  assert.deepEqual(joined("@4 [c4 e4 g4]:2 _:2 | _:4 |", 0.5, 1.5, 2.5), [1500, 1250, 1125]);
  for (const notes of [overlap, "@2 c4 d4 | _ _ |"]) assert.deepEqual(of(`${usual} trigger: multi`, notes), of(usual, notes));
  // Times of 0 jump.
  assert.deepEqual(keys(of("attack: 0ms decay: 0ms sustain: 1 release: 0ms", "@4 _ c4 _ _ | _:4 |").curves[0]), [[0, 1000], [1, 1000], [1, 1500], [2, 1500], [2, 1000]]);
  // Straight in time and not in beats, also where the tempo moves: the release takes 4 s from beat 0.5.
  const slow = song("attack: 0ms decay: 0ms sustain: 1 release: 4s", "@8 c4 _:7 | _:8 |", "tempo { 60 -> 120 }"), curve = slow.automation("P/instrument").filter_cutoff.curves[0], seconds = (b: number) => 8 * Math.log(1 + b / 8);
  for (const b of [1, 2, 3, 4]) assert.ok(Math.abs(Number(valueOf(curve, b)) - (1500 - (500 * (seconds(b) - seconds(0.5))) / 4)) < 0.05, `${b}: ${valueOf(curve, b)}`);
}
{ // An envelope moves an effect, adds to an LFO and an automation, and hears all tracks of a shared instrument.
  const envelope = "envelope { attack: 0ms decay: 0ms sustain: 1 release: 0ms }";
  const { automation } = make(`tempo: 60\ntrack P { sound: SoraotoSynth.ep_keys effects { Delay { mix: 0.3 } } modulate { effects.Delay.mix: 0.25 { ${envelope} } effects.Delay.mix: 0.125 { lfo: sine rate: 1/4 } } }\nsection A 1 { P { @4 _ c4 _ _ | } P.effects.Delay.mix { 0 -> 0.5 } }`), { lfo, curves } = automation("P/Delay#0").mix;
  assert.deepEqual(lfo, [0, 1, 0.125, false]); assert.deepEqual(keys(curves[0]), [[0, 0], [1, 0.125], [1, 0.375], [2, 0.5], [2, 0.25], [4, 0.5]]);
  const shared = make(`tempo: 60\ninstrument I { sound: SoraotoSynth.ep_keys { filter_cutoff: 1000hz } modulate { sound.filter_cutoff: -500hz { ${envelope} } } }\ntrack L { sound: I }\ntrack R { sound: I }\nsection A 1 { L { @4 c4 _ _ _ | } R { @4 _ _ c4 _ | } }`);
  assert.deepEqual(keys(shared.automation("I/instrument").filter_cutoff.curves[0]), [[0, 500], [1, 500], [1, 1000], [2, 1000], [2, 500], [3, 500], [3, 1000]]);
  // With `single`, a note of one track goes on where the other track still plays.
  const both = (trigger: string) => make(`tempo: 60\ntrack L { sound: I }\ntrack R { sound: I }\ninstrument I { sound: SoraotoSynth.ep_keys { filter_cutoff: 1000hz } modulate { sound.filter_cutoff: 500hz { envelope { attack: 500ms decay: 500ms sustain: 0 release: 0ms trigger: ${trigger} } } } }\nsection A 1 { L { @4 c4:2 _ c4 | } R { @4 _ c4:2 _ | } }`).automation("I/instrument").filter_cutoff.curves[0];
  assert.deepEqual([0.5, 1.5, 2.5, 3.5].map((b) => valueOf(both("single"), b)), [1500, 1000, 1000, 1000]); assert.deepEqual([0.5, 1.5, 2.5, 3.5].map((b) => valueOf(both("multi"), b)), [1500, 1500, 1000, 1500]);
  // The copy of a track that only ducking hears moves along the whole track.
  const lane = make(`tempo: 60\ntrack D { sound: SoraotoDrums.pop effects { Gain { gain: 0db } } modulate { effects.Gain.gain: 6db { ${envelope} } } }\ntrack P { sound: SoraotoSynth.ep_keys duck { D.Kick: -6db } }\nsection A 1 { D { @4 Kick: x... | Snare: ..x. | } P { @1 c4 | } }`);
  assert.deepEqual(lane.automation("D.Kick/Gain#0"), lane.automation("D/Gain#0")); assert.ok(keys(lane.automation("D/Gain#0").gain.curves[0]).length > 5);
}
{ // Windows of bars begin at the bars, also after a rest and in another meter.
  const accents = (align: string) => make(`track P { sound: SoraotoSynth.ep_keys }
    macro First($n: Notes) -> Notes { return $n |> window(time: 1bar, align: ${align}) |> flat_map |$w| { $w.items |> take(1) } }
    section A 1 { P { @4 c4 d e f | } } section B 2 { meter: 3/4 P { @4 _ c4 d | e4 f g | } |> First() }`).track("P").notes.map((n) => n[0]);
  assert.deepEqual(accents("bar"), [0, 1, 2, 3, 5, 7]); assert.deepEqual(accents("stream_start"), [0, 1, 2, 3, 5, 8]);
}
{ // What the engine cannot play is reported where it stands, and the rest plays.
  const { source, problems, plan } = read("track D { sound: SoraotoDrums.pop }\nsection A 1 { D { @4 Kick: x... | Gong: x... | } }");
  assert.deepEqual(problems.map((p) => [p.severity, source.slice(p.from, p.to)]), [["error", "x"]]);
  assert.equal(plan.tracks[0].notes.length, 1);
}
{ // The state reaches the plugin as CBOR, and its files with their contents.
  const keeps = { ...catalog, SoraotoSynth: { ...catalog.SoraotoSynth, state: true } }, source = `track P { sound: SoraotoSynth.ep_keys { state { a: 1 } files { \"a.bin\": \"sha256:${"0".repeat(64)}\" } } }\nsection A 1 { P { @1 c4 | } }`, { song, diagnostics } = compile(source, { catalog: keeps });
  assert.deepEqual(diagnostics, []);
  const { problems, sources } = buildPlan(song, Object.values(keeps));
  assert.deepEqual(problems, []); assert.deepEqual([...sources[0].state!], [0xa1, 0x61, 0x61, 1]); assert.deepEqual(sources[0].files, { "a.bin": "0".repeat(64) });
}
{ // The name of a plugin stays when other parts of the song change, so that an edit does not replace it.
  const ids = (more: string, level: number) => make(`${more} track P { sound: SoraotoSynth.ep_keys effects { Reverb { mix: ${level} } EQ { } EQ { } } }\nsection A 1 { P { @1 c4 | } }`).sources.map((s) => s.id), before = ids("", 0.2), after = ids("track N { sound: SoraotoSynth.ep_keys }", 0.4);
  assert.equal(new Set(before).size, before.length); assert.deepEqual(after.filter((id) => !id.startsWith("N/")), before);
}
{ // The instrument is told how a note is played, by the number in its descriptor.
  const song = (sound: string, performance: string, notes: string) => make(`track P { sound: ${sound} performance: ${performance} }\nsection A 1 { P { @4 ${notes} | } }`), numbers = (m: ReturnType<typeof make>) => m.track("P").notes.map((n) => n[5]), warned = (m: ReturnType<typeof make>) => m.problems.map((p) => p.message);
  const known = catalog.SoraotoSynth.articulations!, guitar = song("SoraotoSynth.acoustic_guitar", "guitar", 'e4 e4{ technique: hammer } e4{ technique: palm_mute articulation: accent } e4{ articulation: "let_ring" }');
  assert.deepEqual([numbers(guitar), warned(guitar)], [[0, known.hammer, known.palm_mute, known.let_ring], []]);
  assert.equal(guitar.track("P").notes[3][3], guitar.track("P").notes[0][3], "an articulation leaves the velocity alone");
  // Without a number the note sounds as usual, and the first one says so.
  const drums = song("SoraotoDrums", "guitar", "e4{ technique: bend } e4{ technique: slide } e4{ technique: slide } e4>");
  assert.deepEqual(numbers(drums), [0, 0, 0, 0]);
  assert.deepEqual(warned(drums).filter((m) => m.includes("technique")), ["SoraotoDrums does not know the technique slide, so the note sounds as usual"]);
  assert.deepEqual(warned(song("SoraotoDrums", "bass", "e2 e2 e2 e2")), [], "the usual way of a bass is no surprise");
}
{ // Clips keep their times in beats and in seconds, and each content is there once.
  const audio = (path: string) => ({ sha256: path.endsWith("b.wav") ? "b" : "a", sampleRate: 44100, channels: 1, frames: 441000 });
  const built = (body: string) => { const { song, diagnostics } = compile(`tempo: 60 track V { gain: -3db } track P { sound: SoraotoSynth.ep_keys }
    section A 2 { P { pickup { @4 c4 } @1 c4 | c4 | } V { audio { ${body} } } }`, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []); return buildPlan(song, Object.values(catalog)); };
  const { plan, audio: files, tracks, problems } = built(`1.1 "a.wav" 1.2 "b.wav" { length: 2beats gain: 1db reverse: true loop { source_end: 1s repeat: infinite } fade_out { duration: 1s curve: ease_out } } 2.1 "same.wav" { loop { source_start: 1s source_end: 2s repeat: 2 crossfade: 0.1s } }`);
  assert.deepEqual(problems, []);
  const v = plan.channels.findIndex((c) => c.id === "V");
  assert.deepEqual(plan.clips, [[v, 0, 1, null, 0, 10, 0, false, null, null, null], [v, 1, 2, 2, 0, 10, 1, true, [0, 1, 0, 0], null, [1, 3]], [v, 0, 5, null, 0, 10, 0, false, [1, 2, 2, 0.1], null, null]]);
  assert.deepEqual(files.map((f) => [f.path, f.sha256]), [["a.wav", "a"], ["b.wav", "b"]]);
  assert.deepEqual(plan.tracks[tracks.indexOf("V")], { id: "V", channel: v, bend: 0, notes: [] });
  near(built('2.1 "a.wav"').rest, 6);
  const long = built('1.1 "a.wav" { length: 1beat fade_in { duration: 2s } }');
  assert.deepEqual([long.problems.map((p) => p.message), long.plan.clips], [["This fade is longer than the clip, which sounds for 1s"], undefined]);
}
{ // Where a file is cut, a fade of 3 ms keeps the end from clicking, unless the next clip goes on with it.
  const audio = () => ({ sha256: "a", sampleRate: 44100, channels: 1, frames: 441000 }), short = [0.003, 0];
  const fades = (body: string) => { const { song, diagnostics } = compile(`tempo: 60 track V { } section A 4 { V { audio { ${body} } } }`, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []); const { plan, problems } = buildPlan(song, []); assert.deepEqual(problems, []); return (plan.clips ?? []).map((c) => c.slice(9)); };
  assert.deepEqual(fades('1.1 "a.wav"'), [[null, null]], "the file itself begins and ends as it is");
  assert.deepEqual(fades('1.1 "a.wav" { source_start: 1s } 2.1 "a.wav" { length: 1/4 }'), [[short, null], [null, short]]);
  assert.deepEqual(fades('1.1 "a.wav" { source_start: 1s fade_in { duration: 0ms } source_end: 2s fade_out { duration: 0ms } }'), [[null, null]], "0 ms leaves it out");
  for (const f of fades('1.1 "a.wav" { source_start: 1s source_end: 1.002s }')[0]) near((f as number[])[0], 0.001);
  // Parts of one sound, also reversed, longer, and with a gain of their own.
  const parts = (more: string, a: string, b: string) => fades(`1.1 "a.wav" { ${a} ${more} } 1.3 "a.wav" { ${b} ${more} gain: -6db }`);
  assert.deepEqual(parts("", "length: 1/2", "source_start: 2s"), [[null, null], [null, null]]);
  assert.deepEqual(parts("reverse: true", "length: 1/2", "source_end: 8s"), [[null, null], [null, null]]);
  assert.deepEqual(parts("stretch: 2", "length: 1/2", "source_start: 1s"), [[null, null], [null, null]]);
  assert.deepEqual(parts("source_tempo: 90", "length: 1/2", "source_start: 1.333333s"), [[null, null], [null, null]]);
  assert.deepEqual(parts("", "length: 1/2", "source_start: 2.1s"), [[null, short], [short, null]], "another place of the file");
  assert.deepEqual(parts("", "length: 1/2", "source_start: 2s reverse: false transpose: 1st"), [[null, short], [short, null]]);
  assert.deepEqual(parts("", "length: 1/2 fade_out { duration: 0.1s }", "source_start: 2s"), [[null, [0.1, 0]], [short, null]], "what fades out does not go on");
  // The end of a loop is where its last pass stops.
  assert.deepEqual(fades('1.1 "a.wav" { source_end: 2s loop { repeat: 3 } }'), [[null, short]]);
  assert.deepEqual(fades('1.1 "a.wav" { loop { source_start: 1s source_end: 2s repeat: 2 } }'), [[null, null]]);
  assert.deepEqual(fades('1.1 "a.wav" { length: 5/4 loop { source_start: 1s source_end: 2s repeat: infinite } }'), [[null, short]]);
}
{ // A comp plays each take between the middles of its crossfades (§64.10). At 60 bpm a beat is a second.
  const audio = (path: string) => ({ sha256: path, sampleRate: 48000, channels: 1, frames: 480000 }), P = 1;
  const built = (part: string, top = "tempo: 60") => { const { song, diagnostics } = compile(`${top} track V { } section A 4 { V { ${part} } }`, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []); return buildPlan(song, Object.values(catalog)); };
  const lines = (part: string, top?: string) => (built(part, top).plan.clips ?? []).map((c) => c.slice(1).map((v) => (typeof v === "number" ? +v.toFixed(6) : Array.isArray(v) ? v.map((x) => +x.toFixed(6)) : v)));
  const AB = 'take A { 1.1 "a" } take B { 1.1 "b" { gain: -2db } }', X = "crossfade: 0.2s";
  assert.deepEqual(lines(`takes { ${AB} ${X} comp { 1.1 A 1.3 B 2.1 _ } }`), [[0, 0, null, 0, 2.1, 0, false, null, null, [0.2, P]], [1, 1.9, null, 1.9, 4.1, -2, false, null, [0.2, P], [0.2, P]]], "each half of a crossfade is on its side of the place");
  assert.deepEqual(lines(`takes { ${AB} comp { 1.1 A 1.3 B } }`).map((l) => [l[1], l[3], l[4]]), [[0, 0, 2.0025], [1.9975, 1.9975, 10]], "5 ms are the usual length, and the last line has no end");
  const one = 'length: 2bars fade_in { duration: 1s }';
  assert.deepEqual(built(`takes { take A { 1.2 "a" { ${one} } } take B { 1.1 "b" } comp { 1.1 A 2.1 A } }`).plan.clips, built(`audio { 1.2 "a" { ${one} } }`).plan.clips, "one take sounds like the same clip in audio");
  assert.deepEqual(built(`takes { ${AB} comp { 1.1 A } }`).audio.map((a) => a.path), ["a"], "a take that is not heard needs no memory");
  // A linear track sounds like parts at the same places, also over the end of a section and under a tempo that changes.
  const whole = (track: string, part: string) => { const { song, diagnostics } = compile(`tempo: 60 track V { ${track} } section A 2 { ${part} } section B 2 { tempo { 60 120 } } arrangement { A B }`, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []); const { plan, audio: files } = buildPlan(song, Object.values(catalog)); return [plan.clips, files]; };
  for (const body of ['audio { 1.2 "a" { source_tempo: 90 fade_out { duration: 20ms } } 2.4 "b" }', 'takes { take A { 1.1 "a" } take B { 2.3 "b" } comp { 1.1 A 2.4 B } }']) assert.deepEqual(whole(body, ""), whole("", `V { ${body} }`), "a linear track sounds like a part");
  assert.deepEqual(lines(`takes { ${AB} crossfade: 0ms comp { 1.1 A 1.3 B } }`).map((l) => [l[4], l[8], l[9]]), [[2, null, null], [10, null, null]], "without a crossfade there is a plain cut");
  assert.deepEqual(lines(`takes { ${AB} crossfade: 9s comp { 1.1 A 1.3 B 1.4 A } }`).map((l) => [l[1], l[4], l[8], l[9]]), [[0, 2.5, null, [1, P]], [1.5, 3.5, [1, P], [1, P]], [2.5, 10, [1, P], null]], "crossfades never meet");
  assert.deepEqual(lines(`takes { take A { 1.1 "a" { fade_in { duration: 3s } fade_out { duration: 1s } } 3.4 "c" } ${X} comp { 1.2 A 2.1 _ 3.1 A } }`).map((l) => [l[0], l[1], l[8], l[9]]), [[0, 0.9, [0.2, P], [0.2, P]], [0, 7.9, [0.2, P], [1, 0]], [1, 11, null, null]], "a crossfade stands for the fade of a clip that is cut there");
  assert.deepEqual(lines(`takes { take A { 1.1 "a" { reverse: true } } ${X} comp { 1.1 _ 1.3 A 2.1 _ } }`)[0].slice(1, 7), [1.9, null, 5.9, 8.1, 0, true], "backwards");
  const slow = built(`takes { take A { 1.1 "a" { stretch: 2 } } ${X} comp { 1.1 _ 1.3 A 2.1 _ 3.1 A } }`);
  assert.deepEqual([slow.audio.length, slow.plan.clips!.map((c) => [c[4], c[5]].map((v) => +v.toFixed(6)))], [1, [[1.9, 4.1], [7.9, 20]]], "parts of one changed sound are made once");
  const turns = built(`takes { take A { 1.1 "a" { source_end: 1s loop { repeat: 6 } } } ${X} comp { 1.1 _ 1.3 A 2.1 _ } }`);
  assert.deepEqual([turns.audio[0].change, turns.plan.clips![0].slice(4, 9)], [{ from: 0, to: 1, reverse: false, loop: [0, 1, 6, 0], seconds: 6, map: [[0, 0], [6, 6]], transpose: 0, formant: 0 }, [1.9, 4.1, 0, false, null]], "a loop is done before it is cut");
  const quiet = built(`takes { ${AB} comp { 1.1 _ } }`);
  assert.deepEqual([quiet.plan.clips, quiet.rest, quiet.tracks], [undefined, 0, ["V"]]);
  assert.deepEqual(built(`takes { take A { 4.1 "a" } comp { 1.1 A } }`).rest, 6, "the last line goes on after the section");
  const fast = lines(`takes { ${AB} ${X} comp { 1.1 A 2.1 B } }`, "tempo: 120").map((l) => [l[1], l[4]]);
  assert.deepEqual(fast, [[0, 2.1], [3.8, 10]], "crossfades are seconds, whatever the tempo");
}
{ // A muted clip keeps its place in the text, and nothing of it reaches the engine.
  const audio = () => ({ sha256: "a", sampleRate: 44100, channels: 1, frames: 441000 });
  const built = (body: string) => { const { song, diagnostics } = compile(`tempo: 60 track V { } section A 1 { V { audio { ${body} } } }`, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []); return [song.tracks[0].clips.map((c) => c.mute), buildPlan(song, [])] as const; };
  const [mutes, some] = built('1.1 "a.wav" { mute: true } 1.2 "a.wav" { mute: false length: 1/4 } 1.3 "a.wav" { mute: true source_start: 1s }');
  assert.deepEqual([mutes, some.plan.clips!.map((c) => [c[2], c[10]])], [[true, false, true], [[1, [0.003, 0]]]], "what is silent does not go on with the sound");
  const [, none] = built('1.1 "a.wav" { mute: true }');
  assert.deepEqual([none.plan.clips, none.audio, none.rest, none.tracks], [undefined, [], 0, ["V"]]);
}
{ // A clip that changes its length, pitch or formants plays a sound made for it.
  const audio = () => ({ sha256: "a", sampleRate: 44100, channels: 1, frames: 441000 });
  const built = (body: string, top = "tempo: 120", more = "") => { const { song, diagnostics } = compile(`${top} track V { } section A 4 { V { audio { ${body} } } ${more} }`, { catalog, audio }); assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []); return buildPlan(song, Object.values(catalog)); };
  const one = built('1.1 "a.wav" { stretch: 1.5 fade_out { duration: 12s } } 2.1 "a.wav" { stretch: 1.5 } 3.1 "a.wav" { transpose: 2st source_start: 1s reverse: true } 4.1 "a.wav" { stretch: 1 }');
  assert.deepEqual(one.plan.clips!.map((c) => c.slice(1, 9)), [[0, 0, null, 0, 15, 0, false, null], [0, 4, null, 0, 15, 0, false, null], [1, 8, null, 0, 9, 0, false, null], [2, 12, null, 0, 10, 0, false, null]]);
  assert.deepEqual(one.audio.map((a) => a.change), [{ from: 0, to: 10, reverse: false, loop: null, seconds: 15, map: [[0, 0], [15, 10]], transpose: 0, formant: 0 }, { from: 1, to: 10, reverse: true, loop: null, seconds: 9, map: [[0, 0], [9, 9]], transpose: 2, formant: 0 }, undefined]);
  // Clips that go on with the same audio are parts of one sound, the same as without the cut.
  for (const [more, second, third, top, tempo] of [
    ["stretch: 1.5 transpose: 3st", "source_start: 1s", "source_start: 3s"], ["stretch: 1.5 reverse: true", "source_end: 9s", "source_end: 7s"],
    ["source_tempo: 90", "source_start: 2s", "source_start: 6s", "tempo: 120", "tempo { 120 | 60 -> 90 | % | % | }"],
  ] as const) {
    const whole = built(`1.1 "a.wav" { ${more} }`, top, tempo), cut = built(`1.1 "a.wav" { ${more} length: 3/4 } 1.4 "a.wav" { ${more} ${second} length: 6/4 gain: -6db } 3.2 "a.wav" { ${more} ${third} }`, top, tempo);
    assert.deepEqual([cut.problems, cut.audio.map((a) => a.change)], [[], whole.audio.map((a) => a.change)], more);
    const parts = cut.plan.clips!.map((c) => [c[4], c[5]]); near(parts[0][0], 0); near(parts[1][0], parts[0][1]); near(parts[2][0], parts[1][1]); near(parts[2][1], whole.plan.clips![0][5]);
    assert.ok(cut.plan.clips!.every((c) => !c[9] && !c[10]), more);
  }
  assert.equal(built('1.1 "a.wav" { stretch: 1.5 length: 3/4 } 1.4 "a.wav" { stretch: 1.5 source_start: 1.5s }').audio.length, 2, "another place of the file is another sound");
  // 10 s at 90 are 15 beats, also where the tempo changes on the way.
  const steady = built('1.1 "a.wav" { source_tempo: 90 } 2.1 "a.wav" { source_tempo: 90 } 3.1 "a.wav" { source_tempo: 120 }');
  assert.deepEqual([steady.audio.map((a) => a.change?.map), steady.plan.clips!.map((c) => c[1])], [[[[0, 0], [7.5, 10]], undefined], [0, 0, 1]]);
  const step = built('1.1 "a.wav" { source_tempo: 90 }', "tempo: 120", "tempo { 120 | % | 60 | % | }").audio[0].change!;
  assert.deepEqual([step.map, step.seconds], [[[0, 0], [4, 5.333333333], [11, 10]], 11]);
  // A tempo that changes right where the clip ends is none that it has.
  const edge = built('1.1 "a.wav" { source_tempo: 60 source_end: 8.000000001s }', "tempo: 120", "tempo { 120 | % | 20 | % | }");
  assert.deepEqual([edge.problems, edge.audio[0].change!.map.length], [[], 2]);
  const loop = built('1.1 "a.wav" { stretch: 2 length: 2bars loop { source_end: 1s repeat: infinite } }').audio[0].change!;
  assert.deepEqual([loop.loop, loop.seconds, loop.map], [[0, 1, 3, 0], 4, [[0, 0], [4, 2]]]);
  // Warp: places of the file are heard at beats after the start of the clip.
  const map = (body: string, top?: string, more?: string) => { const b = built(`1.1 "a.wav" { ${body} }`, top, more); assert.deepEqual(b.problems, [], body); return b.audio[0].change?.map; };
  assert.deepEqual(map("warp { 0.6s: 1/4 1.3s: 1/2 }"), [[0, 0], [0.5, 0.6], [1, 1.3], [9.7, 10]], "after the last marker it goes on as fast as it is");
  assert.deepEqual(map("warp { 0.6s: 1/4 10s: 5/1 }"), [[0, 0], [0.5, 0.6], [10, 10]]);
  assert.deepEqual(map("warp { 0.6s: 1/4 10s: 5/1 }", "tempo: 100"), [[0, 0], [0.6, 0.6], [12, 10]], "the beats stay when the tempo changes");
  assert.deepEqual(map("source_tempo: 100 source_end: 7s warp { 0.6s: 3/8 }"), [[0, 0], [0.75, 0.6], [6.083333333, 7]]);
  assert.deepEqual(map("stretch: 2 source_end: 2s warp { 1s: 1/2 }"), [[0, 0], [1, 1], [3, 2]]);
  assert.deepEqual(map("source_start: 1s source_end: 3s warp { 2.2s: 1/2 }"), [[0, 0], [1, 1.2], [1.8, 2]]);
  assert.deepEqual(map("source_end: 3s reverse: true warp { 1.8s: 1/2 }"), [[0, 0], [1, 1.2], [2.8, 3]], "a marker is a place of the file, also backwards");
  assert.deepEqual(map("source_end: 2s warp { 1.2s: 1/2 2s: 1/1 } loop { repeat: 2 }"), [[0, 0], [1, 1.2], [2, 2], [3, 3.2], [4, 4]], "each pass of a loop is moved in the same way");
  assert.deepEqual(map("source_end: 2s warp { 1.2s: 1/2 2s: 1/1 } loop { repeat: infinite } length: 5/4"), [[0, 0], [1, 1.2], [2, 2], [2.5, 2.6]]);
  assert.deepEqual(map("source_end: 4s warp { 1.2s: 1/2 4s: 8/4 }", "tempo: 120", "tempo { 120 | 80 | % | % | }"), [[0, 0], [1, 1.2], [2, 2.133333333], [5, 4]], "between markers it follows the tempo");
  assert.equal(map("warp { 1s: 1/2 }"), undefined, "nothing moves");
  // A cut does not change what a warped clip sounds like.
  for (const [whole, ...cut] of [
    ["source_end: 8s warp { 1.2s: 1/2 4s: 8/4 8s: 4/1 }", "source_end: 2.6s warp { 1.2s: 1/2 2.6s: 5/4 }", "source_start: 2.6s source_end: 8s warp { 4s: 3/4 8s: 11/4 }"],
    ["source_end: 8s warp { 1.2s: 1/2 }", "source_end: 2.7s warp { 1.2s: 1/2 }", "source_start: 2.7s source_end: 8s"],
    ["source_end: 8s reverse: true warp { 6.8s: 1/2 4s: 8/4 0s: 4/1 }", "source_start: 5.4s source_end: 8s reverse: true warp { 6.8s: 1/2 5.4s: 5/4 }", "source_end: 5.4s reverse: true warp { 4s: 3/4 0s: 11/4 }"],
  ]) { const b = built(`1.1 "a.wav" { ${cut[0]} } 2.2 "a.wav" { ${cut[1]} gain: -2db }`); assert.deepEqual([b.problems, b.audio.map((a) => a.change)], [[], built(`1.1 "a.wav" { ${whole} }`).audio.map((a) => a.change)], whole); assert.deepEqual([b.plan.clips![0][10], b.plan.clips![1][9]], [null, null]); }
  assert.equal(map("warp { 1.3s: 13/20 2.651042s: 509/384 }"), undefined, "what is written of a time has six digits, and that alone changes nothing");
  for (const [body, times] of [["warp { 1s: 3/16 }", "0.38"], ["warp { 1s: 1/2 1.1s: 1/1 }", "10"]]) { const b = built(`1.1 "a.wav" { ${body} }`); assert.deepEqual([b.problems.map((p) => p.message), b.plan.clips], [[`The sound before this gets ${times} times as long, and 0.5 to 2 is possible`], undefined]); }
  assert.match(built('1.1 "a.wav" { source_end: 0.01s warp { 0.01s: 1/150 } loop { repeat: 90000 } }').problems[0].message, /goes round too often/);
  const fast = built('1.1 "a.wav" { source_tempo: 50 }');
  assert.deepEqual([fast.problems.map((p) => p.message), fast.plan.clips], [["At the tempo of the song this gets 0.42 times as long, and 0.5 to 2 is possible"], undefined]);
  const curved = built('1.1 "a.wav" { source_tempo: 100 }', "tempo: 120", "tempo { 90 -> 140 | % | % | % | }").audio[0].change!;
  assert.ok(curved.map.length > 50 && curved.map.every(([a, b], i) => !i || (a > curved.map[i - 1][0] && b > curved.map[i - 1][1])));
}
console.log("PASS plan of compiled songs");
