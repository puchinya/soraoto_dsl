// Compares the built-in effects and the instruments with the C plugins they were ported from. Plays nothing.
// Needs the C build in build/wasm. `--sensitivity` prints how much the C output moves when its input and
// parameters change in the last bit of f32, which is the basis of the limits below. A number selects one sample rate,
// a plugin's name that plugin, `--part=1/2` every second case of the synthesizer from the first.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createEngine } from "./engine.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { PluginHarness, normalize, paramDef } = createRequire(import.meta.url)("../../wasm/test/helpers/plugin-harness.cjs");
const sensitivity = process.argv.includes("--sensitivity");
const RATES = [44100, 48000, 96000].filter((r, _, all) => !all.some((x) => process.argv.includes(String(x))) || process.argv.includes(String(r)));
const names = process.argv.slice(2).filter((x) => /[a-z]/.test(x) && !x.startsWith("-")), wanted = (name) => !names.length || names.includes(name);
const [part, parts] = (process.argv.find((x) => x.startsWith("--part="))?.slice(7) ?? "1/1").split("/").map(Number);
const SECONDS = 9, FRAMES = 128;

/** A note as the engine takes it. No two events come at once and none halfway between two samples. */
const note = (at, length, pitch, velocity, expressions = []) => [at + 0.0001, length, pitch, velocity, 0xffff, 0, expressions];
/** Key 37, the rim, is left out: an integer division in C stops its two tones. The roll of cymbals needs more than the 48 voices. */
const drums = {
  beat: Array.from({ length: 128 }, (_, k) => note(k * 0.0625 + (k % 3) * 0.002, 0.05, [36, 42, 38, 46, 45, 51, 39, 49, 41, 43, 47, 48, 50, 44][(k * 5) % 14], 0.35 + ((k * 5) % 13) * 0.05)),
  roll: Array.from({ length: 160 }, (_, k) => note(k * 0.022, 0.05, [49, 51, 57, 59][k % 4], 0.4)),
};
/** For the synthesizer. In `legato` a phrase ends only after its last note has faded: C has no attack for a note that begins before. */
const phrases = {
  chords: [
    ...[36, 52, 59, 64].map((p, k) => note(k * 0.003, 0.5, p, 0.5 + k * 0.1, [[0.1, 1, 0.5], [0.15, 4, 0.6], [0.2, 2, 0.7], [0.25, 3, 0.9], [0.3, 5, -0.5]])),
    ...Array.from({ length: 12 }, (_, k) => note(0.7 + k * 0.06, 0.05 + (k % 3) * 0.08, 40 + ((k * 7) % 48), 0.3 + (k % 4) * 0.2)),
  ],
  legato: [0, 1.4].flatMap((at) => [45, 57, 52, 40].map((p, k) => note(at + k * 0.11, k === 3 ? 0.2 : 0.17, p, 0.6 + k * 0.1, k === 1 ? [[0.03, 1, 2]] : []))),
  pedal: [21, 33, 45, 57, 64, 72, 81, 93, 100, 108].map((p, k) => note(k * 0.09, 0.12, p, 0.2 + ((k * 3) % 8) * 0.1)),
  crowd: Array.from({ length: 60 }, (_, k) => note(k * 0.031, 0.4, 36 + ((k * 11) % 50), 0.4 + (k % 5) * 0.1)),
};
/**
 * Largest accepted difference in dB: its RMS relative to the C output, and its peak. While a parameter moves, a delay
 * may change its length one sample earlier or later, so there the C plugin's own sensitivity plus 6 dB counts if it is larger.
 * The same goes for the synthesizer, which may change to a wavetable with fewer partials one sample earlier or later.
 */
const LIMIT = { rms: -120, peak: -100 };
/** The piano finds the force of a hammer in steps and stops when it is close enough. C's own sensitivity, about -57 dB, would hide mistakes. */
const PIANO = { rms: -80, peak: -90 };

const cases = [
  ...["bass", "drums", "guitar", "keys", "lead", "mix_bus", "pad"].map((preset) => ["channel-strip", { preset }]),
  ["channel-strip", { drive: 12, params: { low_gain: 9, mid_gain: -12, mid_q: 6, high_gain: 8, comp_threshold: -40, comp_ratio: 12, comp_attack: 0.001, makeup_gain: 6, width: 1.6, balance: -0.4, mix: 0.8 } }],
  ["channel-strip", { ramps: { hpf_freq: [20, 600], mid_gain: [-18, 18], mid_freq: [200, 6000], comp_threshold: [0, -50], width: [0, 2], balance: [-1, 1] } }],
  ["sidechain", { sidechain: true }],
  ["sidechain", { sidechain: true, ramps: { amount: [0, -24], release: [0.02, 1] } }],
  ["sidechain", {}],
  ...["ambience", "chamber", "hall", "plate", "room"].map((preset) => ["reverb", { preset }]),
  ["reverb", { params: { mix: 1, decay: 12, damping: 0, width: 2, early_late: 1, room_size: 1, predelay: 0.2 } }],
  ["reverb", { ramps: { mix: [0, 1], decay: [0.2, 6], room_size: [0.2, 0.9], predelay: [0, 0.1] } }],
  ["stereo-delay", {}],
  ["stereo-delay", { params: { left: 0.21, right: 0.34, ping_pong: 0, feedback: 0.7, mix: 0.5, feedback_high_pass: 300, feedback_low_pass: 4000 } }],
  ["stereo-delay", { drive: 18, params: { time: 0.05, feedback: 0.98, mix: 1 } }],
  ["stereo-delay", { ramps: { time: [0.1, 0.4], feedback: [0, 0.9], mix: [0, 1], feedback_low_pass: [500, 18000] } }],
  ["master-limiter", { params: { release: 0.08, lookahead: 0.005 } }],
  // The two ranges of the ceiling differ. This value is exact in both after normalizing to f32; -0.3 is not.
  ["master-limiter", { drive: 18, params: { ceiling: -0.9375, release: 0.05, lookahead: 0.002, soft_clip: 0.4 } }],
  ["master-limiter", { drive: 18, params: { lookahead: 0.01 }, ramps: { ceiling: [0, -6], input_gain: [-12, 12], release: [0.02, 1] } }],
];

const module = (name) => new WebAssembly.Module(readFileSync(new URL(`../../build/engine/${name}.wasm`, import.meta.url)));
const [engine, relay, tone, drum, synth] = ["engine-wasm", "relay", "tone", "drum-machine", "super-synth-reference"].map(module);

const automate = (ramps = {}, seconds = SECONDS) => Object.fromEntries(Object.entries(ramps).map(([path, [from, to]]) => [path, { curves: [[[0, from, 1], [seconds, to, 0]]] }]));

/** An instrument alone on a track at unity gain. */
function solo(module, { notes, params, preset, ramps, seconds = SECONDS }) {
  const tracks = [{ id: "solo", instrument: 0, channel: 0, notes }];
  const plan = { tempo: [[0, null, 60, 60, 0]], length: seconds, master: 1, plugins: [{ automation: automate(ramps, seconds) }], channels: [{ id: "solo", source: 0 }, { id: "master" }], edges: [{ id: "a", from: 0, to: 1 }], tracks };
  return { plan, plugins: [{ module, memory: "shared", params, preset }] };
}

/** The C limiter counts the delay of its true peak detector, 8 samples, as lookahead; the engine adds it, as spec §65.5 says. */
const ported = (effect, options, latency, rate) => (effect === "master-limiter" ? { ...options, params: { ...options.params, lookahead: (latency - 8) / rate } } : options);

const drumCases = [
  ...["studio", "pop", "rock", "edm", "lofi"].map((preset) => ["beat", { preset }]),
  ["beat", { params: { kit: 2, tone: 1, punch: 0, room: 1, humanize: 1, output_gain: 1 } }],
  ["roll", {}],
  ["beat", { ramps: { tone: [0, 1], punch: [1, 0], room: [0, 1], humanize: [0, 1], output_gain: [0.1, 0.9] } }],
];

const cPresets = JSON.parse(readFileSync(new URL("../../wasm/plugins/dsp/super-synth/presets.json", import.meta.url)));
const cGain = (preset) => cPresets[preset]?.master_gain ?? 0.12;
const legato = ["acid_bass", "mono_lead", "sax_warm", "synth_bass", "vintage_lead"];
const synthDescriptor = JSON.parse(readFileSync(new URL("../../wasm/plugins/dsp/super-synth/rust/descriptor.json", import.meta.url)));
const synthPresets = Object.keys(JSON.parse(readFileSync(new URL("../../wasm/plugins/dsp/super-synth/rust/presets.json", import.meta.url))));
/** The physical models by the value of `engine_model`, with the prefix of their parameters. */
const models = [["pluck", 1], ["tine", 2], ["bow", 3], ["flute", 4], ["reed", 5], ["brass", 6], ["vocal", 7]];
/** All parameters of a model at one end of their range, alternating if `step` is 1. A wind instrument needs some pressure and a reed that is not closed. */
const extremes = (prefix, engine_model, first, step) => Object.fromEntries([["engine_model", engine_model], ...synthDescriptor.parameters.filter((d) => d.path.startsWith(`${prefix}_`)).map((d, i) => [d.path, (first + i * step) % 2 ? d.max : /pressure$|aperture$/.test(d.path) ? 0.35 : d.min])]);
const synthCases = [
  // C cannot represent the 5.1 Hz of these two.
  ...synthPresets.map((preset) => [legato.includes(preset) ? "legato" : "chords", { preset, params: ["flute_air", "soft_lead"].includes(preset) ? { lfo1_rate: 5 } : {} }]),
  ["crowd", {}],
  ["crowd", { params: { polyphony_limit: 5, dynamic_voice_limit: 0, oversample: 0, portamento: 0.05, unison_voices: 1 } }],
  ["crowd", { params: { unison_voices: 8, oversample: 2, adaptive_quality: 1, cpu_budget: 0.8, saturation: 0.8 } }],
  ["legato", { params: { voice_mode: 2, note_priority: 1, portamento: 0.1, amp_release: 0.1 } }],
  ["legato", { params: { voice_mode: 2, note_priority: 2, sustain_pedal: 0, amp_release: 0.1, stereo_filter: 0, filter_mode: 1 } }],
  ["chords", { params: { fm_source: 1, fm_amount: 0.8, ring_mix: 0.4, phase_distortion: 0.6, filter_mode: 2, osc_a_warp: 0.7 } }],
  ["chords", { params: { fm_source: 2, fm_amount: 0.8, hard_sync: 0.7, sync_ratio: 3.3, osc_b_level: 1, osc_b_warp: 0.5, osc_a_position: 0.25, pulse_width: 0.2 } }],
  ["chords", { params: { mod1_source: 1, mod1_destination: 0, mod1_amount: 0.3, mod2_source: 8, mod2_destination: 1, mod2_amount: -0.4, mod3_source: 2, mod3_destination: 7, mod3_amount: 0.6, mod4_source: 9, mod4_destination: 8, mod4_amount: 1 } }],
  ["chords", { params: { mod1_source: 3, mod1_destination: 2, mod1_amount: 0.5, mod2_source: 6, mod2_destination: 3, mod2_amount: 0.5, mod3_source: 7, mod3_destination: 6, mod3_amount: 0.6, noise_level: 0.6, noise_color: 0.7, master_gain: 1, voice_gain: 1 } }],
  ...models.flatMap(([prefix, value]) => [
    ...[[1, 0], [0, 1], [1, 1]].map(([first, step]) => ["chords", { params: { ...extremes(prefix, value, first, step), filter_cutoff: 16000 } }]),
    ["legato", { params: { engine_model: value, voice_mode: 2, portamento: 0.05, amp_release: 0.1, oversample: 0, mod1_source: 1, mod1_destination: 4, mod1_amount: 0.8, mod2_source: 8, mod2_destination: 5, mod2_amount: -0.9 } }],
  ]),
  ["pedal", { preset: "concert_grand", params: { sustain_pedal: 1 } }],
  ["pedal", { preset: "concert_grand", mode: "realtime", params: { sustain_pedal: 1 } }],
  ["crowd", { preset: "concert_grand", params: { oversample: 0, piano_hammer_noise: 1 } }],
  ["legato", { preset: "concert_grand", params: { voice_mode: 2, amp_release: 0.1 } }],
  ["chords", { params: { ...extremes("piano", 8, 1, 0), filter_cutoff: 16000, amp_release: 1 } }],
  ["chords", { params: { ...extremes("piano", 8, 0, 1), filter_cutoff: 16000, amp_release: 1 } }],
  ["crowd", { params: { engine_model: 3, cpu_budget: 0.5, dynamic_voice_limit: 1, adaptive_quality: 1 } }],
  ["chords", { ramps: { filter_cutoff: [400, 9000], osc_a_position: [0, 1], unison_detune: [0, 40], pan: [-1, 1], amp_attack: [0.001, 0.2], chorus_depth: [0, 1], master_gain: [0.05, 0.3] } }],
];

/** Chords, a run and a pause, different on both sides. One beat is one second. */
function song(effect, options) {
  const { drive = 0, params, preset, ramps = {}, sidechain } = options;
  const notes = (shift) => [
    ...Array.from({ length: 24 }, (_, k) => [k * 0.125, 0.09, 33 + ((k * 11 + shift) % 60), 0.5, 0xffff, 0, []]),
    ...[36, 48, 55, 64].map((p) => [3.2, 0.8, p + shift, 0.4, 0xffff, 0, []]),
    ...Array.from({ length: 16 }, (_, k) => [6.5 + k * 0.05, 0.03, 60 + ((k * 5 + shift) % 30), 0.9, 0xffff, 0, []]),
  ];
  const automation = automate(ramps);
  const plan = {
    tempo: [[0, null, 60, 60, 0]], length: SECONDS, master: 3, plugins: [{}, {}, {}],
    channels: [{ id: "left", source: 0, balance: -0.7 }, { id: "right", source: 1, balance: 0.7 }, { id: "key", source: 2 }, { id: "master", inserts: effect ? [3] : [] }],
    edges: [{ id: "a", from: 0, to: 3, gain: drive }, { id: "b", from: 1, to: 3, gain: drive }],
    tracks: [
      { id: "left", instrument: 0, channel: 0, notes: notes(0) },
      { id: "right", instrument: 1, channel: 1, notes: notes(3) },
      { id: "key", instrument: 2, channel: 2, notes: Array.from({ length: 16 }, (_, k) => [k * 0.5, 0.05, 36, 0.8, 0xffff, 0, []]) },
    ],
  };
  const plugins = [{ wave: 1, release: 0.05 }, { wave: 0, release: 0.3 }, { release: 0.02 }].map((params) => ({ module: tone, memory: "shared", params: { level: 0.5, ...params } }));
  if (effect) {
    plan.plugins.push({ automation });
    plugins.push({ module: `builtin:soraoto/${effect}`, params, preset });
    if (sidechain) plan.edges.push({ id: "k", from: 2, sidechain: [3, 2] });
  } else if (sidechain) {
    plan.master = 2;
    plan.edges = [];
  }
  return { plan, plugins };
}

const render = (rate, effect, options) => renderSong(rate, song(effect, options));
async function renderSong(rate, { plan, plugins }, mode) {
  const e = await createEngine({ engine, relay, sampleRate: rate, workers: 1 });
  const s = await e.load(plan, plugins, { mode }), frames = Math.ceil(s.length / FRAMES) * FRAMES;
  const out = [new Float32Array(frames), new Float32Array(frames)];
  let at = 0;
  await s.render({ frames, onBlock(l, r) { out[0].set(l, at); out[1].set(r, at); at += FRAMES; } });
  const { faults } = s.status();
  await s.dispose();
  return { out, faults };
}

/** The C version turns a logarithmic parameter into its value with a cubic that is up to 0.6% low. Returns the normalized
 *  value with which it gets the exact one. */
function normalizedForC(definition, value) {
  const n = normalize(definition, value);
  if (definition.scale?.kind !== "log") return n;
  const octaves = Math.log2(definition.max / definition.min), x = n * octaves, whole = Math.floor(x), wanted = 2 ** (x - whole);
  let f = x - whole;
  for (let i = 0; i < 6; i++) f -= (1 + f * (0.69314718 + f * (0.24022651 + f * 0.05550411)) - wanted) / (0.69314718 + f * (0.48045302 + f * 0.16651233));
  // The cubic jumps from 1.99 to 2 at every octave.
  return Math.min(1, (whole + (wanted > 1.995 ? 1 : Math.min(f, 0.999999))) / octaves);
}

/** The same input, notes and parameter points through the C plugin. A `jitter` other than 0 moves everything by one
 *  unit in the last place, in directions that depend on it. Only the interval of oscillator B stays: just below 0 it is 0.5% flat in C. */
function reference(rate, plugin, { preset, params = {}, ramps = {}, notes = [], seconds = SECONDS, mode = "offline" }, input, key, jitter = 0) {
  const h = new PluginHarness(root, `plugins/${plugin}/plugin.wasm`, { sampleRate: rate, processMode: mode });
  let seed = jitter;
  const flip = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 31 ? 1 : -1; };
  const ulp = (x) => (jitter ? Math.min(1, x * (1 + flip() * 2 ** -23)) : x);
  const values = preset ? h.descriptor["x-net.daradara.soraotodsl-browser"].presets[preset] : {};
  if (preset) h.applyPreset(preset);
  const set = (path, value) => { const d = paramDef(h.descriptor, path); h.process(0, { params: [{ id: d.id, normalized: path === "osc_b_semitones" ? normalize(d, value) : ulp(normalizedForC(d, value)), offset: 0 }] }); };
  for (const d of h.descriptor.parameters) if (jitter || d.scale?.kind === "log") set(d.path, values[d.path] ?? d.default);
  // C still has its old piano as value 2.
  for (const [path, value] of Object.entries(params)) set(path, path === "engine_model" && value > 1 ? value + 1 : value);
  const silence = new Float32Array(FRAMES), frames = input[0].length, latency = h.e.soraoto_plugin_latency_samples();
  const out = [new Float32Array(frames + FRAMES * 8), new Float32Array(frames + FRAMES * 8)];
  const all = notes.flatMap(([start, length, pitch, velocity, , , expressions], i) => [
    { kind: 1, pitch, velocity, time: start }, ...expressions.map(([offset, expressionId, value]) => ({ kind: 3, expressionId, value, time: start + offset })), { kind: 2, pitch, time: start + length },
  ].map((e) => ({ ...e, noteId: i + 1, frame: Math.round(e.time * rate) }))).sort((a, b) => a.frame - b.frame);
  const block = (x, at) => x.map((c) => { const b = at < frames ? c.slice(at, at + FRAMES) : silence; return jitter ? b.map((v) => v * (1 + flip() * 2 ** -23)) : b; });
  for (let at = 0; at < frames + latency; at += FRAMES) {
    // The engine sends the first and last value of every 32 samples.
    const points = [];
    for (let offset = 0; offset < FRAMES; offset += 32) for (const o of [offset, offset + 31]) for (const [path, [from, to]] of Object.entries(ramps)) {
      const d = paramDef(h.descriptor, path), x = Math.min(1, (at + o) / (seconds * rate));
      points.push({ id: d.id, normalized: ulp(normalizedForC(d, from + (to - from) * x)), offset: o });
    }
    const inputs = [block(input, at)];
    if (h.inBuses.length > 1) inputs.push(key ? block(key, at) : [silence, silence]);
    const events = all.filter((e) => e.frame >= at && e.frame < at + FRAMES).map((e) => ({ ...e, offset: e.frame - at }));
    const [o] = h.process(FRAMES, { inputs, params: points, events });
    o.forEach((c, i) => out[i].set(c, at));
  }
  h.close();
  return Object.assign(out.map((c) => c.subarray(latency, latency + frames)), { latency });
}

/** The largest change of the C output for four choices of `jitter`. */
function ownSensitivity(c, ...args) {
  const all = [1, 2, 3, 4].map((jitter) => difference(reference(...args, jitter), c));
  return { rms: Math.max(...all.map((d) => d.rms)), peak: Math.max(...all.map((d) => d.peak)) };
}

const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
function difference(a, b) {
  let error = 0, power = 0, peak = 0;
  for (const c of [0, 1]) for (let i = 0; i < a[c].length; i++) {
    const d = a[c][i] - b[c][i];
    error += d * d; power += b[c][i] ** 2; peak = Math.max(peak, Math.abs(d));
  }
  return { rms: Math.max(-240, db(Math.sqrt(error / power))), peak: db(peak) };
}

function report(name, options, rate, made, c, own, limit = LIMIT) {
  const { rms, peak } = made ? difference(made.out, c) : own;
  const ok = !made || (rms <= Math.max(limit.rms, own.rms + 6) && peak <= Math.max(limit.peak, own.peak + 6) && !made.faults);
  if (!ok) failed++;
  const what = options.preset ?? (options.ramps ? "moving" : options.params?.engine_model ? `set, model ${options.params.engine_model}` : options.params ? "set" : "default");
  console.log(`${sensitivity ? "    " : ok ? "PASS" : "FAIL"} ${name} ${what}, ${rate} Hz (${rms.toFixed(1)} dB, peak ${peak.toFixed(1)} dB${made && own.rms > -240 ? `; C itself ${own.rms.toFixed(1)} dB, peak ${own.peak.toFixed(1)} dB` : ""})`);
}

if (!existsSync(`${root}build/wasm/plugins/effects/reverb/plugin.wasm`)) throw new Error("no C plugins: cmake --build build/wasm");
let failed = 0;
// What the UI shows and what songs store is unchanged, except for Gain and Limiter, which now follow spec §65.
// The engine needs more WebAssembly features than C did, sorts tags as spec §30.9 says and keeps versions and values of presets out of the descriptor.
const { builtins } = await createEngine({ engine, relay });
for (const effect of ["channel-strip", "sidechain", "reverb", "stereo-delay"].filter(wanted)) {
  const name = `builtin:soraoto/${effect}`, descriptor = builtins.get(name);
  const h = new PluginHarness(root, `plugins/effects/${effect}/plugin.wasm`), same = (d) => JSON.stringify({ ...d, required_wasm_features: 0, "x-net.daradara.soraotodsl-browser": 0 }, (k, v) => (k === "soraoto.preset_version" ? undefined : k === "tags" ? [...v].sort() : typeof v === "bigint" ? Number(v) : v));
  const ok = same(descriptor) === same(h.descriptor);
  h.close();
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} descriptor of ${name}`);
}
for (const rate of RATES) {
  const inputs = new Map();
  const input = async (drive, sidechain) => {
    const id = `${drive} ${sidechain}`;
    if (!inputs.has(id)) inputs.set(id, (await render(rate, null, { drive, sidechain })).out);
    return inputs.get(id);
  };
  for (const [effect, options] of cases.filter(([effect]) => wanted(effect))) {
    const main = await input(options.drive ?? 0, false), key = options.sidechain ? await input(0, true) : null;
    const plugin = `effects/${effect}`, c = reference(rate, plugin, options, main, key);
    const own = sensitivity || options.ramps ? ownSensitivity(c, rate, plugin, options, main, key) : { rms: -Infinity, peak: -Infinity };
    const made = sensitivity ? null : await render(rate, effect, ported(effect, options, c.latency, rate));
    report(effect, options, rate, made, c, own);
  }
  const instrument = async (plugin, module, name, options) => {
    // The presets of the engine are equally loud and those of C are not, so both get the gain of C.
    if (plugin === "super-synth" && !options.ramps?.master_gain) options = { ...options, params: { master_gain: cGain(options.preset), ...options.params } };
    const silence = [0, 1].map(() => new Float32Array(Math.ceil(((options.seconds ?? SECONDS) * rate) / FRAMES) * FRAMES));
    const c = reference(rate, `dsp/${plugin}`, options, silence);
    const made = sensitivity ? null : await renderSong(rate, solo(module, options), options.mode), off = made && difference(made.out, c);
    const grand = options.preset === "concert_grand" || options.params?.engine_model === 8;
    const lenient = sensitivity || options.ramps || (plugin === "super-synth" && !grand && (off.rms > LIMIT.rms || off.peak > LIMIT.peak));
    report(`${plugin} ${name}`, options, rate, made, c, lenient ? ownSensitivity(c, rate, `dsp/${plugin}`, options, silence, null) : { rms: -Infinity, peak: -Infinity }, grand ? PIANO : LIMIT);
  };
  for (const [name, options] of wanted("drum-machine") ? drumCases : []) await instrument("drum-machine", drum, name, { ...options, notes: drums[name] });
  for (const [name, options] of wanted("super-synth") ? synthCases.filter((_, i) => i % parts === part - 1) : []) await instrument("super-synth", synth, name, { ...options, notes: phrases[name], seconds: 2.2 });
}
// Not process.exit(): Node 26 can then wait forever for a background compilation that waits for this thread.
process.exitCode = failed ? 1 : 0;
