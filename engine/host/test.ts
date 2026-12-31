// Renders songs through the WebAssembly engine in Node. Plays nothing.
import { readFileSync } from "node:fs";
import { makeCatalog } from "../build-catalog.ts";
import { compile } from "../compiler/index.ts";
import { buildPlan } from "../compiler/plan.ts";
import { Pieces } from "./pcm.ts";
import { createEngine as create, type EngineOptions, type Loop, type Plan, type Source } from "./engine.ts";

/** With `--alone` one thread computes everything, as on a page that cannot share memory. */
const alone = process.argv.includes("--alone"), createEngine = (o: EngineOptions) => create({ ...o, alone });
const dir = new URL("../../build/engine/", import.meta.url);
const module = (name) => new WebAssembly.Module(readFileSync(new URL(`${name}.wasm`, dir)));
const [engine, relay, tone, echo, drum, synth] = ["engine-wasm", "relay", "tone", "echo", "drum-machine", "soraoto-synth"].map(module);
/** The parts of a browser that the output needs. */
const browser = globalThis as any;
/** The fixture whose fault is chosen by the digits after its marker. 5 traps, 2 returns NaN. */
const faulty = (code) => {
  const b = readFileSync(new URL("faults.wasm", dir)), at = b.indexOf("SORAOTO-FAULT:");
  b.write(String(code).padStart(2, "0"), at + 14, "latin1");
  return new WebAssembly.Module(b);
};

let failed = 0;
const check = (name, pass, detail = "") => { if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };

/** Six instruments with an echo each, a bus with two echoes, a send, automation and a tempo ramp. */
function song(): { plan: Plan; sources: Source[] } {
  const channels = [], edges = [], plugins = [], sources = [], tracks = [];
  const add = (module, params, more = {}) => { sources.push({ module, params }); plugins.push(more); return plugins.length - 1; };
  for (let i = 0; i < 6; i++) {
    const source = add(tone, { level: 0.3, release: 0.2 + i * 0.1, wave: i % 2 }, { automation: { level: { curves: [[[0, 0.1, 1], [4, 0.4, 0]]], lfo: i === 2 ? [0, 0.5, 0.2, true] : undefined } } });
    const insert = add(echo, { time: 0.05 + i * 0.03, feedback: 0.4, mix: 0.3 });
    channels.push({ id: `t${i}`, source, inserts: [insert], gain: [[0, -6, 4], [4, 0, 0]], balance: i / 6 - 0.4 });
    tracks.push({ id: `t${i}`, instrument: source, channel: i, bend: i === 1 ? [[0, 0, 1], [2, 2, 1], [3, 0, 0]] : 0, notes: Array.from({ length: 24 }, (_, k) => [k * 0.31 + i * 0.01, 0.25, 45 + ((k * 7 + i * 5) % 36), 0.4, 0xffff, 0, []]) });
  }
  channels.push({ id: "bus", inserts: [add(echo, { time: 0.4, feedback: 0.6, mix: 0.5 }), add(echo, { time: 0.013, feedback: 0.1, mix: 0.2 })] }, { id: "master" });
  for (let i = 0; i < 6; i++) edges.push({ id: `m${i}`, from: i, to: 7 }, { id: `s${i}`, from: i, to: 6, pre: i % 2 === 0, gain: -12 });
  edges.push({ id: "bus", from: 6, to: 7 });
  return { plan: { tempo: [[0, 4, 120, 90, 1], [4, null, 90, 90, 0]], length: 9, channels, master: 7, edges, plugins, tracks }, sources };
}

type Place = "shared" | "isolated";
interface Options { workers?: number; on?: boolean; memory?: Place | ((i: number) => Place); loop?: Loop; at?: number; frames?: number }
async function render(made: { plan: any; sources: any[] }, { workers = 1, on = alone, memory = "shared", ...options }: Options = {}) {
  const place = (x, i) => (typeof x.module === "string" ? {} : { memory: typeof memory === "function" ? memory(i) : memory });
  const e = await create({ engine, relay, workers, alone: on });
  const s = await e.load(made.plan, made.sources.map((x, i) => ({ ...place(x, i), ...x })));
  const before = String(s.memoryUse), started = performance.now();
  let hash = 2166136261, peak = 0, finite = true;
  await s.render({ ...options, onBlock(...channels) {
    for (const c of channels) {
      for (const v of new Uint32Array(c.buffer, c.byteOffset, c.length)) hash = Math.imul(hash ^ v, 16777619) >>> 0;
      for (const v of c) { peak = Math.max(peak, Math.abs(v)); finite &&= Number.isFinite(v); }
    }
  } });
  const ms = performance.now() - started, steady = before === String(s.memoryUse), status = s.status();
  return { hash, peak, finite, ms, steady, status, traps: await s.dispose() };
}

// Stems (spec §52.5): all channels that go to the master add up to it, sample by sample.
{
  const made = song(), out = [0, 1].map(() => [] as number[]), sums = [0, 1].map(() => [] as number[]);
  made.plan.taps = [0, 1, 2, 3, 4, 5, 6].map((from) => ({ from, at: 2, gain: 0 }));
  const e = await createEngine({ engine, relay, workers: 2 }), s = await e.load(made.plan, made.sources.map((x) => ({ ...(typeof x.module !== "string" && { memory: "shared" as const }), ...x })));
  let at = 0;
  await s.render({ frames: 96000, onTap: (_, ...c) => c.forEach((x, i) => x.forEach((v, k) => { sums[i][at + k] = (sums[i][at + k] ?? 0) + v; })), onBlock(...c) { c.forEach((x, i) => x.forEach((v, k) => { out[i][at + k] = v; })); at += 128; } });
  await s.dispose();
  const worst = Math.max(...out.map((c, i) => c.reduce((m, v, k) => Math.max(m, Math.abs(v - sums[i][k])), 0)));
  check("stems add up to the master", at >= 96000 && worst < 1e-6 && out[0].some((v) => Math.abs(v) > 0.05), `differ by ${worst}`);
}

// Audio clips (spec §64): the samples of the file, also from a mono one and beside plugins, for every way to compute them.
{
  const files = [[0.031, 0.047], [0.013]].map((waves, i) => {
    const frames = 150_000 + i, channels = waves.map((w) => Float32Array.from({ length: frames }, (_, k) => 0.4 * Math.sin(k * w))), pieces = new Pieces(channels.length);
    for (let at = 0; at < frames; at += 4096) pieces.add(channels.map((c) => c.subarray(at, at + 4096)));
    return { id: `file ${i}`, channels: channels.length as 1 | 2, frames, body: async () => pieces.end(), samples: channels };
  }), audio = files.map((f) => { const whole = f.body(); return { ...f, body: () => whole }; });
  const only: Plan = { tempo: [[0, null, 120, 120, 0]], length: 9, channels: [{ id: "a" }, { id: "master" }], master: 1, edges: [{ id: "a", from: 0, to: 1 }], plugins: [], tracks: [{ id: "a", channel: 0, notes: [] }],
    clips: [[0, 0, 1, null, 0, files[0].frames / 48000, 0, false, null, null, null], [0, 1, 8, null, 0, 1, 0, false, null, null, null]] };
  const e = await createEngine({ engine, relay, workers: 2 }), s = await e.load(only, [], { audio });
  let at = 0, wrong = -1;
  await s.render({ frames: 240_000, onBlock(...block) { block.forEach((x, c) => x.forEach((v, k) => {
    const n = at + k, want = (files[0].samples[c][n - 24_000] ?? 0) + (n >= 192_000 ? files[1].samples[0][n - 192_000] : 0);
    if (Math.abs(v - want) > (n < 192_000 ? 0 : 1e-7) && wrong < 0) wrong = n;
  })); at += 128; } });
  // The movement of an effect belongs to the place in the song, not to where the playback begins.
  for (const [name, params] of Object.entries({ chorus: { depth: 0.5, voices: 3 }, flanger: { cycle: 0.7, feedback: 0.3 }, phaser: { stages: 6 }, tremolo: { depth: 1, spread: 1 }, "auto-filter": { lfo_amount: 30 }, "tremolo in beats": { depth: 1 } })) {
    // The tempo changes before the middle, and one turn of the last one is a beat.
    const beats = name.endsWith("in beats"), more: Pick<Plan, "plugins"> & Partial<Plan> = beats ? { tempo: [[0, 1, 120, 120, 0], [1, null, 90, 90, 0]], plugins: [{ automation: { cycle: { curves: [[[0, 0.5, 0], [1, 60 / 90, 0]]] } } }] } : { plugins: [{}] };
    const moving = await e.load({ ...only, clips: [only.clips![0]], channels: [{ id: "a", inserts: [0] }, { id: "master" }], ...more }, [{ module: `builtin:soraoto/${name.split(" ")[0]}`, params }], { audio });
    const late = 64_000, part: number[] = [], whole: number[] = [];
    await moving.render({ at: late, frames: 12_800, onBlock(l) { part.push(...l); } });
    await moving.render({ frames: late + 12_800, onBlock(l) { whole.push(...l); } });
    // Playing from the middle fades in for 10 ms, and what an effect remembers needs a moment to be the same.
    const apart = part.slice(4096).reduce((m, v, i) => Math.max(m, Math.abs(v - whole[late + 4096 + i])), 0);
    check(`${name} from the middle moves as from the beginning`, apart < 1e-4 && Math.max(...part) > 0.05, `differs by ${apart}`);
    await moving.dispose();
  }
  // The same files stay where they are, others take the place of those that are gone.
  const uses: number[] = [];
  for (let i = 0; i < 8; i++) { await s.update({ ...only, clips: [only.clips![i % 2]].map((c) => [c[0], 0, ...c.slice(2)] as typeof c) }, [], { audio: [audio[i % 2]] }); uses.push(s.memoryUse[0]); }
  check("clips are the samples of their files", at >= 240_000 && wrong < 0, `differ at ${wrong}`);
  check("audio files give their memory back", uses[7] === uses[3], uses.join(", "));
  const refused = await s.update({ ...only }, [], { audio: [] }).then(() => "", (x) => x.message);
  check("a clip without its file is refused", /no audio file/.test(refused), refused);
  await s.dispose();
  const made = song();
  made.plan.clips = [[2, 0, 0.5, 6, 0.1, 3, -6, true, [0.5, 1.5, 0, 0.1], [0.1, 1], [0.5, 2]], [6, 1, 1, null, 0, 2, 0, false, null, null, null]];
  const results = [];
  for (const [workers, on] of [[1, false], [2, false], [4, false], [1, true]] as const) {
    const e = await create({ engine, relay, workers, alone: on }), s = await e.load(made.plan, made.sources, { audio });
    let hash = 2166136261;
    const steady = String(s.memoryUse);
    await s.render({ onBlock(...block) { for (const x of block) for (const v of new Uint32Array(x.buffer, x.byteOffset, x.length)) hash = Math.imul(hash ^ v, 16777619) >>> 0; } });
    results.push(steady === String(s.memoryUse) && hash);
    await s.dispose();
  }
  check("clips beside plugins: identical samples with 1, 2 and 4 workers and one thread", results.every((h) => h && h === results[0]), results.join(", "));
}

// Safari limits the memories of a page and keeps unused ones, so songs one after the other must share theirs.
{
  const Real = WebAssembly.Memory, made = [], hashes = new Set(), errors = [], again = song();
  WebAssembly.Memory = function (size) { made.push(size.maximum); return new Real(size); } as any;
  const e = await createEngine({ engine, relay, workers: 2 }), counts = [];
  for (let i = 0; i < 6; i++) {
    const s = await e.load(again.plan, again.sources.map((x) => ({ memory: i % 2 ? "isolated" : "shared", ...x })));
    let hash = 2166136261;
    await s.render({ frames: 96000, onBlock(...c) { for (const x of c) for (const v of new Uint32Array(x.buffer, x.byteOffset, x.length)) hash = Math.imul(hash ^ v, 16777619) >>> 0; } });
    hashes.add(hash);
    await s.dispose();
    counts.push(made.length);
    if (!s.status().position || (await s.dispose()).length) errors.push("status");
    await s.play().then(() => errors.push("play"), () => {});
    await e.load(again.plan, again.sources.map((x, k) => (k ? { memory: "isolated", ...x } : { ...x, preset: "none" }))).then(() => errors.push("load"), () => {});
  }
  WebAssembly.Memory = Real;
  check("later songs use the memories of ended ones", counts[1] === counts[5] && hashes.size === 1, `${counts.join(", ")} memories, ${hashes.size} different renderings`);
  check("an ended song cannot be played", !errors.length, errors.join(", "));
  check("a page has room for many isolated plugins", made.reduce((a, b) => a + b, 0) * 65536 < 8 * 2 ** 30, `${made.length} memories reserve ${made.reduce((a, b) => a + b, 0) / 16384} GiB`);
}

// Imports: only memories, tables, globals and WebAssembly functions reach the audio threads.
for (const [name, m, allowed] of [["engine", engine, ["env.memory"]] as const, ["relay", relay, ["env.memory", "engine.engine_store8"]] as const]) {
  const imports = WebAssembly.Module.imports(m).map((i) => `${i.module}.${i.name}`);
  check(`${name} imports nothing from JavaScript`, imports.every((i) => (allowed as readonly string[]).includes(i)), imports.join(", "));
}

const big = song(), base = await render(big);
check("a song renders", base.peak > 0.05 && base.finite && base.status.finished && !base.status.faults, `peak ${base.peak.toFixed(3)}, ${base.ms.toFixed(0)} ms`);
check("no memory is allocated while rendering", base.steady);
const mixed = (i: number): Place => (i % 2 ? "isolated" : "shared");
for (const [name, options] of [
  ["2 workers", { workers: 2 }], ["4 workers", { workers: 4 }], ["isolated, 1 worker", { memory: "isolated" }],
  ["isolated, 4 workers", { workers: 4, memory: "isolated" }], ["mixed memories, 4 workers", { workers: 4, memory: mixed }],
] as [string, Options][]) {
  const r = await render(big, options);
  check(`identical samples: ${name}`, r.hash === base.hash && r.steady, `${r.ms.toFixed(0)} ms`);
}
const loop: Options = { loop: [20000, 61003], at: 5000, frames: 300000 };
const [one, four] = [await render(big, loop), await render(big, { ...loop, workers: 4, memory: "isolated" })];
check("identical samples: loop from the middle", one.hash === four.hash && one.hash !== base.hash && one.peak > 0.05);

// One good track next to a plugin that fails.
const broken = (code, memory) => ({
  plan: { tempo: [[0, null, 120, 120, 0]], length: 4, channels: [{ id: "good", source: 0 }, { id: "bad", source: 1, inserts: [2] }, { id: "master" }], master: 2, edges: [{ id: "a", from: 0, to: 2 }, { id: "b", from: 1, to: 2 }], plugins: [{}, {}, {}],
    tracks: [{ id: "good", instrument: 0, notes: [[0, 3, 60, 0.8, 0xffff, 0, []]] }, { id: "bad", instrument: 1, notes: [[0, 3, 64, 0.8, 0xffff, 0, []]] }] },
  sources: [{ module: tone }, { module: tone }, { module: faulty(code), memory }],
});
const single = broken(0, "isolated");
single.plan.tracks[1].notes = [];
const good = await render(single);
for (const [name, code] of [["trap", 5], ["NaN", 2]]) {
  const r = await render(broken(code, "isolated"), { workers: 2 });
  check(`isolated ${name}: the rest of the song is unchanged`, r.hash === good.hash && r.status.faults > 0 && r.status.faulty === "Fault Fixture" && r.traps.length === (code === 5 ? 1 : 0), `${r.status.faulty}, ${r.status.faults} faults, ${r.traps.length} traps`);
}
// Writes to its input, outside its buffers, and to static memory. Its own channel is silent, so any change comes from elsewhere.
const apart = (code) => { const made: any = broken(code, "isolated"); made.plan.channels[1].gain = -200; return made; };
const clean = await render(apart(0));
for (const code of [1, 3, 4]) {
  const r = await render(apart(code), { workers: 2 });
  check(`isolated wrong write ${code}: the rest of the song is unchanged`, r.hash === clean.hash && r.peak > 0.05 && !r.status.broken);
}
const stopped = await render(broken(5, "shared"), { workers: 2 }).then(() => null, (e) => e);
check("shared trap: the engine stops with an error", /stopped the engine/.test(stopped?.message), stopped?.message);

// The effects in the engine, two on a key, next to a module.
const fx = (name, params = {}, more = {}) => ({ module: `builtin:soraoto/${name}`, params, ...more });
function mixedAll() {
  const made = song();
  const add = (source, channel) => { made.sources.push(source); made.plan.plugins.push({}); (made.plan.channels[channel].inserts ??= []).push(made.sources.length - 1); return made.sources.length - 1; };
  for (let i = 0; i < 6; i++) add(fx("channel-strip", {}, { preset: ["lead", "bass", "guitar", "keys", "pad", "drums"][i] }), i);
  const ducker = add(fx("sidechain", { amount: -12 }), 1);
  made.plan.edges.push({ id: "key", from: 0, sidechain: [ducker, 2] });
  made.plan.plugins[add(fx("gain"), 2)].automation = { gain: { curves: [[[0, -60, 1], [6, 6, 0]]] } };
  const pressed = add(fx("compressor", { threshold: -40, detector: 1, lookahead: 0.004, sidechain_high_pass: 80 }), 4);
  made.plan.edges.push({ id: "key2", from: 0, sidechain: [pressed, 2] });
  add(fx("compressor", { threshold: -30 }), 5);
  made.plan.plugins[add(fx("eq", { band1_enabled: 1, band1_type: 0, band1_frequency: 90, band1_slope_db_oct: 3, band2_enabled: 1, band2_gain: 8 }), 0)].automation = { band2_frequency: { curves: [[[0, 200, 1], [6, 6000, 0]]] } };
  made.plan.plugins[add(fx("delay", { interpolation: 1 }), 2)].automation = { time: { curves: [[[0, 0.1, 1], [6, 0.3, 0]]] } };
  add(fx("stereo-delay", { feedback: 0.6 }), 3);
  add(fx("distortion", {}, { preset: "crunch" }), 2);
  add(fx("chorus", { voices: 4 }), 3);
  add(fx("noise-gate", { threshold: -30, lookahead: 0.002, sidechain_high_pass: 100 }), 4);
  add(fx("flanger", { feedback: -0.8 }), 2);
  add(fx("phaser", { stages: 8, spread: 1 }), 3);
  add(fx("tremolo", { shape: "square", cycle: 0.25 }), 4);
  add(fx("auto-filter", {}, { preset: "auto_wah" }), 2);
  add(fx("expander", { threshold: -20 }), 3);
  add(fx("de-esser", { threshold: -50 }), 4);
  add(fx("enveloper", { attack_gain: 9, sustain_gain: -6 }), 2);
  add(fx("multiband-compressor", {}, { preset: "dense" }), 3);
  add(fx("amp-simulator", {}, { preset: "lead_stack" }), 4);
  add(fx("bitcrusher", { bits: 6, sample_rate: 9000 }), 2);
  add(fx("exciter", { harmonics: 0.3 }), 3);
  add(fx("pitch-shifter", { pitch: 7, mix: 0.5 }), 4);
  add(fx("reverb", { mix: 1 }, { preset: "hall" }), 6);
  add(fx("master-limiter", { ceiling: -1 }), 7);
  return made;
}
const effects = mixedAll(), first = await render(effects);
check("a song with every built-in effect renders", first.peak > 0.05 && first.peak <= 0.892 && first.finite && first.steady && !first.status.faults, `peak ${first.peak.toFixed(3)}, ${first.ms.toFixed(0)} ms`);
for (const workers of [2, 4]) {
  const r = await render(effects, { workers });
  check(`identical samples: built-in effects, ${workers} workers`, r.hash === first.hash, `${r.ms.toFixed(0)} ms`);
}
/** The five kits at once, each on its own track. */
const kits = {
  plan: { tempo: [[0, null, 150, 150, 0]], length: 12, master: 5, plugins: Array(5).fill({}), channels: [...Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, source: i, gain: -9 })), { id: "master" }], edges: Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, from: i, to: 5 })),
    tracks: Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, instrument: i, channel: i, notes: Array.from({ length: 48 }, (_, k) => [k * 0.25, 0.1, 35 + ((k * 7 + i * 3) % 25), 0.7, 0xffff, 0, []]) })) },
  sources: ["studio", "pop", "rock", "edm", "lofi"].map((preset) => ({ module: drum, preset })),
};
const beat = await render(kits);
check("five drum machines render", beat.peak > 0.05 && beat.finite && beat.steady && !beat.status.faults, `peak ${beat.peak.toFixed(3)}, ${beat.ms.toFixed(0)} ms`);
for (const [name, options] of [["4 workers", { workers: 4 }], ["isolated, 4 workers", { workers: 4, memory: "isolated" }]] as [string, Options][]) check(`identical samples: drum machines, ${name}`, (await render(kits, options)).hash === beat.hash);

/** Ten sounds of the synthesizer at once. Between their notes they sleep. */
const synths = {
  plan: { tempo: [[0, null, 120, 120, 0]], length: 8, master: 10, plugins: Array(10).fill({}), channels: [...Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, source: i, gain: 6 })), { id: "master" }], edges: Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, from: i, to: 10 })),
    tracks: Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, instrument: i, channel: i, notes: Array.from({ length: 8 }, (_, k) => [k < 6 ? k * 0.4 : k, 0.35, 40 + ((k * 7 + i * 5) % 36), 0.7, 0xffff, 0, k % 3 ? [] : [[0.1, 1, 1], [0.2, 4, 0.5]]]) })) },
  sources: ["supersaw_lead", "acid_bass", "warm_pad", "glass_pluck", "organ_keys", "noise_riser", "bright_pluck", "strings_wide", "vocal_ah", "concert_grand"].map((preset) => ({ module: synth, preset })),
};
const chord = await render(synths);
check("ten synthesizers render", chord.peak > 0.05 && chord.finite && chord.steady && !chord.status.faults, `peak ${chord.peak.toFixed(3)}, ${chord.ms.toFixed(0)} ms`);
for (const [name, options] of [["4 workers", { workers: 4 }], ["isolated, 4 workers", { workers: 4, memory: "isolated" }]] as [string, Options][]) check(`identical samples: synthesizers, ${name}`, (await render(synths, options)).hash === chord.hash);

// Envelopes that notes start (spec §48.3), on an instrument and on an effect, while the tempo moves.
const catalog = makeCatalog(), enveloped = (amount: string) => {
  const { song: s, diagnostics } = compile(`tempo: 120
    track P { sound: SoraotoSynth.warm_pad { filter_cutoff: 300hz } effects { Delay { mix: 0.1 } }
      modulate { sound.filter_cutoff: ${amount} { envelope { attack: 20ms decay: 200ms sustain: 0.3 release: 300ms } } effects.Delay.mix: 0.4 { envelope { attack: 0ms decay: 50ms sustain: 0 release: 0ms } } } }
    track B { sound: SoraotoSynth.acid_bass modulate { sound.filter_cutoff: 1khz { envelope { attack: 5ms decay: 90ms sustain: 0.2 release: 50ms trigger: single } } } }
    section A 2 { tempo { 120 -> 90 } P { @2 [c4 e4 g4] [d4 f4 a4] | @4 [c4 e4 g4] _ [e4 g4 b4] _ | } B { @8 c2*8 | c2*8 | } }`, { catalog });
  if (diagnostics.length) throw new Error(diagnostics[0].message);
  const { plan, sources } = buildPlan(s, Object.values(catalog));
  return { plan, sources: sources.map(({ module, params }) => ({ module: module === "soraoto-synth" ? synth : module, params })) };
}, opened = await render(enveloped("3khz"));
check("envelopes render", opened.peak > 0.01 && opened.finite && opened.steady && !opened.status.faults && (await render(enveloped("0hz"))).hash !== opened.hash, `peak ${opened.peak.toFixed(3)}`);
for (const [name, options] of [["2 workers", { workers: 2 }], ["4 workers", { workers: 4 }], ["isolated, 4 workers", { workers: 4, memory: "isolated" }]] as [string, Options][]) check(`identical samples: envelopes, ${name}`, (await render(enveloped("3khz"), options)).hash === opened.hash);

// Outputs of an instrument that go their own way (spec §46.2).
{
  const drums = (outputs: string, more = "") => {
    const { song: s, diagnostics } = compile(`track Drums { sound: DrumMachine.pop { room: 0.4 output_gain: 0.02 } ${more} ${outputs} }\ngroup Kit { }\nbus Kicks { }\nsection A 1 { Drums { Kick: x...x...x...x... | Snare: ....x.......x... | Hat: x.x.x.x.x.x.x.x. | } }`, { catalog });
    if (diagnostics.length) throw new Error(diagnostics[0].message);
    const { plan, sources } = buildPlan(s, Object.values(catalog));
    return { plan, sources: sources.map(({ params }) => ({ module: drum, params })) };
  }, sound = async (made: { plan: any; sources: any[] }) => {
    const e = await createEngine({ engine, relay, workers: 2 }), s = await e.load(made.plan, made.sources), out: number[] = [];
    await s.render({ onBlock(l) { out.push(...l); } });
    await s.dispose();
    return out;
  }, split = "outputs { kick: Kicks hat: Kit }", loudest = (x: number[]) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), [whole, routed, faded, muted] = await Promise.all([drums(""), drums(split), drums(split, "gain: -96db"), drums(split, "mute: true")].map(sound));
  const apart = loudest(whole.map((v, i) => v - routed[i])) / loudest(whole);
  check("outputs of drums add up to the whole", loudest(whole) > 1e-3 && apart < 0.01, `${apart} of the peak`);
  check("the fader of the track does not reach them, but its mute does", loudest(faded) > 0.3 * loudest(whole) && loudest(muted) === 0, `${loudest(faded) / loudest(whole)}`);
  const once = await render(drums(split));
  for (const [name, options] of [["4 workers", { workers: 4 }], ["isolated, 4 workers", { workers: 4, memory: "isolated" }]] as [string, Options][]) check(`identical samples: outputs, ${name}`, (await render(drums(split), options)).hash === once.hash);
}

if (alone) {
  for (const [name, made] of [["envelopes", enveloped("3khz")], ["a song", big], ["built-in effects", effects], ["drum machines", kits], ["synthesizers", synths]] as const) check(`threads give the same samples: ${name}`, (await render(made, { on: false, workers: 4 })).hash === (await render(made, { memory: "isolated" })).hash);
  // A plugin that never ends takes the thread with it. The page goes on, and the next song gets another thread.
  const e = await createEngine({ engine, relay }), hung = broken(8, "isolated") as { plan: any; sources: any[] }, ends = await e.load(hung.plan, hung.sources), beside = await e.load(big.plan, big.sources);
  const why = await ends.render({ onBlock() {} }).then(() => "", (x) => x.message);
  check("a plugin that never ends is stopped", /does not respond/.test(why) && ends.status().broken && beside.status().broken, why);
  check("its song can be let go", (await ends.dispose()).length === 0 && await ends.play().then(() => false, () => true));
  const next = await e.load(big.plan, big.sources);
  await next.render({ frames: 48000, onBlock() {} });
  check("and the next song plays", next.status().finished && !next.status().broken);
  await next.dispose();
}

const wrong = async (source) => { const s = song(); s.sources[1] = source; return render(s).then(() => null, (e) => e.message); };
check("an unknown built-in effect is refused", /no effect builtin:soraoto\/nothing/.test(await wrong(fx("nothing"))));
check("a built-in effect cannot be isolated", /cannot be isolated/.test(await wrong(fx("gain", {}, { memory: "isolated" }))));

const refused = async (change) => { const s = song(); change(s.plan); return render(s).then(() => null, (e) => e.message); };
check("a feedback route is refused", /feeds back/.test(await refused((p) => p.edges.push({ id: "x", from: 6, to: 6 }))));
check("an unknown field is refused", /not valid/.test(await refused((p) => { p.channels[0].volume = 1; })));

// Playing, with a stand-in for the audio thread. It pulls from another instance of the engine, as the worklet does.
{
  const registered = {};
  let frames = 0;
  browser.AudioWorkletProcessor = class { port = { postMessage() {} }; };
  browser.registerProcessor = (name, c) => { registered[name] = c; };
  browser.sampleRate = 48000;
  await import("./sink.ts" as string);
  Object.defineProperty(browser, "currentFrame", { get: () => frames, configurable: true });
  const context = { sampleRate: 48000, state: "running", get currentTime() { return frames / 48000; }, audioWorklet: { addModule: async () => {} }, addEventListener() {}, removeEventListener() {} };
  // A computer of a CI service may be too slow for real time, so underruns are neither checked nor kept there.
  const CI = !!process.env.CI, heard = [];
  let timer, s;
  browser.AudioWorkletNode = class {
    port: any;
    constructor(_, name, { processorOptions, outputChannelCount: [n] }) {
      const sink = new registered[name]({ processorOptions });
      // As the thread itself knows it: what one thread computed comes as messages, and then the song hears of it later.
      const missed = () => sink.misses ?? s?.status().underruns ?? 0;
      this.port = { postMessage: (m) => sink.port.onmessage({ data: m }) };
      sink.port.postMessage = (m) => this.port.onmessage?.({ data: m });
      timer = setInterval(() => {
        for (let i = 0; i < 8; i++) {
          const out = Array.from({ length: n }, () => new Float32Array(128));
          const before = missed();
          if (!sink.process([], [out], {})) { clearInterval(timer); return; }
          frames += 128;
          if (!CI || missed() <= before) heard.push(out[0]);
        }
      }, 1);
    }
    disconnect() {}
  };
  const reference = [], big = song(), e = await createEngine({ engine, relay, workers: 2 }), sources = big.sources.map((x, i): Source => ({ memory: "shared", id: `p${i}`, ...x }));
  // The first channel and the master, as they are after their faders.
  const own: number[][] = [[], []];
  const offline = await e.load({ ...big.plan, taps: [0, big.plan.master].map((from) => ({ from, at: 2, gain: 0 })) }, sources);
  await offline.render({ onTap: (i, l) => { own[i].push(...l); }, onBlock: (l) => reference.push(l.slice()) });
  await offline.dispose();
  s = await e.load(big.plan, sources, { mode: "realtime" });
  await s.connect(context);
  const wait = async (done) => { for (const end = performance.now() + 20000; !done(); await new Promise((r) => setTimeout(r, 2))) if (performance.now() > end) throw new Error("the song did not play on"); };
  const flat = (blocks) => blocks.flatMap((b) => [...b]);
  /** Whether what is kept is a piece of the channel, near the place that is heard. */
  const same = (kept: Float32Array | null, whole: number[]) => {
    const left = Array.from({ length: 64 }, (_, i) => [...kept!.subarray(i * 256, i * 256 + 128)]).flat(), near = s.status().position;
    if (!left.some((v) => v !== 0)) return false;
    for (let at = Math.max(0, near - 48000); at < near + 24000; at++) { let i = 0; while (i < 8192 && whole[at + i] === left[i]) i++; if (i === 8192) return true; }
    return false;
  };
  const [first0, last0] = [big.plan.channels[0].id!, big.plan.channels[big.plan.master].id!];
  check("no sound is kept unless a channel is looked at", s.kept() === null);
  s.look(first0);
  await s.play();
  await wait(() => s.status().position > 100000);
  check("the sound of a channel is kept", same(s.kept(), own[0]));
  s.look(last0);
  const mixed = s.kept()!, zeros = mixed.every((v) => v === 0);
  check("another channel begins without the sound of the last one", zeros);
  const since = s.status().position;
  await wait(() => s.status().position > since + 48000);
  check("the sound of the master is kept", same(s.kept(), own[1]));
  s.look(first0);
  // An edit that gives the first two channels the number of each other.
  const turn = (c: number) => (c < 2 ? 1 - c : c), [one, two, ...rest] = big.plan.channels;
  await s.update({ ...big.plan, channels: [two, one, ...rest], edges: big.plan.edges.map((x) => ({ ...x, from: turn(x.from), to: turn(x.to) })), tracks: big.plan.tracks.map((x) => ({ ...x, channel: turn(x.channel!) })) }, sources);
  const edited = s.status().position;
  await wait(() => s.status().position > edited + 48000);
  check("an edit does not change the channel whose sound is kept", same(s.kept(), own[0]));
  s.look(null);
  check("nothing is kept when no channel is looked at any more", s.kept() === null);
  const peaks = s.meters(big.plan.channels.length);
  await s.stop();
  // Blocks without sound before the start are the wait for the workers.
  const start = heard.findIndex((b) => b.some((v) => v !== 0)), first = reference.findIndex((b) => b.some((v) => v !== 0));
  const [played, expected] = [flat(heard.slice(start, start + 700)), flat(reference.slice(first, first + 700))];
  check("playing gives the samples of the rendered song", played.every((v, i) => v === expected[i]) && (CI || s.status().underruns === 0), `${s.status().underruns} underruns`);
  check("meters follow the playing song", peaks.length === 8 && peaks.every((p) => p > 0 && p < 4));
  const faded = heard.length;
  await wait(() => heard.length > faded + 8);
  const end = flat(heard.slice(-8)), quiet = heard.length;
  check("stopping fades out", end.every((v) => v === 0));
  await wait(() => heard.length > quiet + 20);
  check("a stopped song is silent", flat(heard.slice(quiet)).every((v) => v === 0));
  s.setInteractive(true);
  await s.play({ at: 96000, loop: [96000, 144000] });
  await wait(() => heard.length > quiet + 1500);
  s.steady();
  const { position, finished } = s.status();
  check("seeking into a loop", position >= 96000 && position < 144000 && !finished && Math.abs(s.beatAt(s.sampleAt(3)) - 3) < 1e-3, `at ${position}`);
  await s.stop();
  const silent = heard.length, begin = frames + 48000;
  await s.play({ from: begin / 48000 });
  await wait(() => frames > begin - 24000);
  check("a song waits for its time", s.status().position === 0 && flat(heard.slice(silent)).every((v) => v === 0));
  await wait(() => s.status().position > 0);
  check("and begins then", frames >= begin && frames < begin + 9600, `${frames - begin} frames later`);
  await s.play({ from: (frames + 480000) / 48000 });
  const calm = heard.length;
  await s.stop();
  await wait(() => heard.length > calm + 20);
  check("a song that waits stops at once, without a sound", flat(heard.slice(calm)).every((v) => v === 0));
  await s.play();
  await wait(() => s.status().position > 0);
  check("the next one does not wait", true);
  check("no trap after playing", (await s.dispose()).length === 0);
  clearInterval(timer);

  // An output that was taken away never answers. Its memory is used again only when it is closed. One thread shares no memory with the output.
  if (!alone) {
    const memories: WebAssembly.Memory[] = [];
    browser.AudioWorkletNode = class { port = { postMessage() {} }; constructor(_, name, { processorOptions }) { memories.push(processorOptions.memory); } disconnect() {} };
    const lost = Object.assign(new EventTarget(), { sampleRate: 48000, state: "interrupted", currentTime: 0, audioWorklet: { addModule: async () => {} } }) as any;
    const used = async () => { const s = await e.load(big.plan, sources, { mode: "realtime" }); await s.connect(lost); await s.dispose(); };
    await used(); await used();
    check("an output that stands still keeps its memory", memories[0] !== memories[1]);
    lost.state = "closed"; lost.dispatchEvent(new Event("statechange"));
    await new Promise((r) => setTimeout(r, 0));
    await used();
    check("a closed output gives it back", memories.slice(0, 2).includes(memories[2]));
  }
}
// Not process.exit(): Node 26 can then wait forever for a background compilation that waits for this thread.
process.exitCode = failed ? 1 : 0;
