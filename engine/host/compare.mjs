// Compares the built-in effects and the drum machine with the C plugins they were ported from. Plays nothing.
// Needs the C build in build/wasm. `--sensitivity` prints how much the C output moves when its input and
// parameters change in the last bit of f32, which is the basis of the limits below. A number selects one sample rate.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createEngine } from "./engine.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { PluginHarness, normalize, paramDef } = createRequire(import.meta.url)("../../wasm/test/helpers/plugin-harness.cjs");
const sensitivity = process.argv.includes("--sensitivity");
const RATES = [44100, 48000, 96000].filter((r, _, all) => !all.some((x) => process.argv.includes(String(x))) || process.argv.includes(String(r)));
const SECONDS = 9, FRAMES = 128;

/** Drums for a song of SECONDS seconds as [seconds, key, velocity]; no two at once and none halfway between two samples. Key 37, the rim, is left out:
 *  an integer division in C stops its two tones. The roll of cymbals needs more than the 48 voices. */
const drums = {
  beat: Array.from({ length: 128 }, (_, k) => [k * 0.0625 + (k % 3) * 0.002 + 0.0001, [36, 42, 38, 46, 45, 51, 39, 49, 41, 43, 47, 48, 50, 44][(k * 5) % 14], 0.35 + ((k * 5) % 13) * 0.05]),
  roll: Array.from({ length: 160 }, (_, k) => [k * 0.022, [49, 51, 57, 59][k % 4], 0.4]),
};
/**
 * Largest accepted difference in dB: its RMS relative to the C output, and its peak. While a parameter moves, a delay
 * may change its length one sample earlier or later, so there the C plugin's own sensitivity plus 6 dB counts if it is larger.
 */
const LIMIT = { rms: -120, peak: -100 };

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
const [engine, relay, tone, drum] = ["engine-wasm", "relay", "tone", "drum-machine"].map(module);

const automate = (ramps = {}) => Object.fromEntries(Object.entries(ramps).map(([path, [from, to]]) => [path, { curves: [[[0, from, 1], [SECONDS, to, 0]]] }]));

/** The drum machine alone on a track at unity gain. */
function drumSong(notes, { params, preset, ramps }) {
  const tracks = [{ id: "drums", instrument: 0, channel: 0, notes: notes.map(([at, key, velocity]) => [at, 0.05, key, velocity, 0xffff, 0, []]) }];
  const plan = { tempo: [[0, null, 60, 60, 0]], length: SECONDS, master: 1, plugins: [{ automation: automate(ramps) }], channels: [{ id: "drums", source: 0 }, { id: "master" }], edges: [{ id: "a", from: 0, to: 1 }], tracks };
  return { plan, plugins: [{ module: drum, memory: "shared", params, preset }] };
}

/** The C limiter counts the delay of its true peak detector, 8 samples, as lookahead; the engine adds it, as spec §65.5 says. */
const ported = (effect, options, latency, rate) => (effect === "master-limiter" ? { ...options, params: { ...options.params, lookahead: (latency - 8) / rate } } : options);

const drumCases = [
  ...["studio", "pop", "rock", "edm", "lofi"].map((preset) => ["beat", { preset }]),
  ["beat", { params: { kit: 2, tone: 1, punch: 0, room: 1, humanize: 1, output_gain: 1 } }],
  ["roll", {}],
  ["beat", { ramps: { tone: [0, 1], punch: [1, 0], room: [0, 1], humanize: [0, 1], output_gain: [0.1, 0.9] } }],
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
async function renderSong(rate, { plan, plugins }) {
  const e = await createEngine({ engine, relay, sampleRate: rate, workers: 1 });
  const s = await e.load(plan, plugins), frames = Math.ceil(s.length / FRAMES) * FRAMES;
  const out = [new Float32Array(frames), new Float32Array(frames)];
  let at = 0;
  await s.render({ frames, onBlock(l, r) { out[0].set(l, at); out[1].set(r, at); at += FRAMES; } });
  const { faults } = s.status();
  await s.dispose();
  return { out, faults };
}

/** The same input, notes and parameter points through the C plugin. A `jitter` other than 0 moves everything by one
 *  unit in the last place, in directions that depend on it. */
function reference(rate, plugin, { preset, params = {}, ramps = {}, notes = [] }, input, key, jitter = 0) {
  const h = new PluginHarness(root, `plugins/${plugin}/plugin.wasm`, { sampleRate: rate });
  let seed = jitter;
  const flip = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 31 ? 1 : -1; };
  const ulp = (x) => (jitter ? Math.min(1, x * (1 + flip() * 2 ** -23)) : x);
  if (preset) h.applyPreset(preset);
  const set = (path, value) => { const d = paramDef(h.descriptor, path); h.process(0, { params: [{ id: d.id, normalized: ulp(normalize(d, value)), offset: 0 }] }); };
  if (jitter) for (const d of h.descriptor.parameters) set(d.path, preset ? h.descriptor["x-net.daradara.soraotodsl-browser"].presets[preset][d.path] ?? d.default : d.default);
  for (const [path, value] of Object.entries(params)) set(path, value);
  const silence = new Float32Array(FRAMES), frames = input[0].length, latency = h.e.soraoto_plugin_latency_samples();
  const out = [new Float32Array(frames + FRAMES * 8), new Float32Array(frames + FRAMES * 8)];
  const block = (x, at) => x.map((c) => { const b = at < frames ? c.slice(at, at + FRAMES) : silence; return jitter ? b.map((v) => v * (1 + flip() * 2 ** -23)) : b; });
  for (let at = 0; at < frames + latency; at += FRAMES) {
    // The engine sends the first and last value of every 32 samples.
    const points = [];
    for (let offset = 0; offset < FRAMES; offset += 32) for (const o of [offset, offset + 31]) for (const [path, [from, to]] of Object.entries(ramps)) {
      const d = paramDef(h.descriptor, path), x = Math.min(1, (at + o) / (SECONDS * rate));
      points.push({ id: d.id, normalized: ulp(normalize(d, from + (to - from) * x)), offset: o });
    }
    const inputs = [block(input, at)];
    if (h.inBuses.length > 1) inputs.push(key ? block(key, at) : [silence, silence]);
    const events = notes.map(([s, pitch, velocity], i) => ({ kind: 1, noteId: i + 1, pitch, velocity, offset: Math.round(s * rate) - at })).filter((e) => e.offset >= 0 && e.offset < FRAMES);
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

function report(name, options, rate, made, c, own) {
  const { rms, peak } = made ? difference(made.out, c) : own;
  const ok = !made || (rms <= Math.max(LIMIT.rms, own.rms + 6) && peak <= Math.max(LIMIT.peak, own.peak + 6) && !made.faults);
  if (!ok) failed++;
  const what = options.preset ?? (options.ramps ? "moving" : options.params ? "set" : "default");
  console.log(`${sensitivity ? "    " : ok ? "PASS" : "FAIL"} ${name} ${what}, ${rate} Hz (${rms.toFixed(1)} dB, peak ${peak.toFixed(1)} dB)`);
}

if (!existsSync(`${root}build/wasm/plugins/effects/reverb/plugin.wasm`)) throw new Error("no C plugins: cmake --build build/wasm");
let failed = 0;
// What the UI shows and what songs store is unchanged, except for Gain and Limiter, which now follow spec §65.
// The engine needs more WebAssembly features than C did.
const { builtins } = await createEngine({ engine, relay });
for (const effect of ["channel-strip", "sidechain", "reverb", "stereo-delay"]) {
  const name = `builtin:soraoto/${effect}`, descriptor = builtins.get(name);
  const h = new PluginHarness(root, `plugins/effects/${effect}/plugin.wasm`), same = (d) => JSON.stringify({ ...d, required_wasm_features: 0 }, (_, v) => (typeof v === "bigint" ? Number(v) : v));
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
  for (const [effect, options] of cases) {
    const main = await input(options.drive ?? 0, false), key = options.sidechain ? await input(0, true) : null;
    const plugin = `effects/${effect}`, c = reference(rate, plugin, options, main, key);
    const own = sensitivity || options.ramps ? ownSensitivity(c, rate, plugin, options, main, key) : { rms: -Infinity, peak: -Infinity };
    const made = sensitivity ? null : await render(rate, effect, ported(effect, options, c.latency, rate));
    report(effect, options, rate, made, c, own);
  }
  for (const [name, settings] of drumCases) {
    const options = { ...settings, notes: drums[name] }, silence = [0, 1].map(() => new Float32Array(Math.ceil((SECONDS * rate) / FRAMES) * FRAMES));
    const c = reference(rate, "dsp/drum-machine", options, silence);
    const own = sensitivity || options.ramps ? ownSensitivity(c, rate, "dsp/drum-machine", options, silence, null) : { rms: -Infinity, peak: -Infinity };
    report(`drum-machine ${name}`, options, rate, sensitivity ? null : await renderSong(rate, drumSong(drums[name], options)), c, own);
  }
}
process.exit(failed ? 1 : 0);
