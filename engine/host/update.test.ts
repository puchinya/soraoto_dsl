// Edits songs while a stand-in for the audio thread plays them in real time. Plays nothing.
import { readFileSync } from "node:fs";
import { Float, encode } from "./cbor.ts";
import { createEngine } from "./engine.ts";
import { ALONE, CI, output } from "./heard.ts";

const dir = new URL("../../build/engine/", import.meta.url);
const module = (name) => new WebAssembly.Module(readFileSync(new URL(`${name}.wasm`, dir)));
const [engine, relay, tone, echo, drum, synth, sketch] = ["engine-wasm", "relay", "tone", "echo", "soraoto-drums", "soraoto-synth", "sketch"].map(module);
const steady = (s) => CI || s.status().underruns === 0;
let failed = 0;
const check = (name, pass, detail = "") => { if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };

/** `names` are tracks with a tone and an echo each. */
interface Made { plan: any; sources: any[]; add?(id: string, module: any, params: object, more?: object): number }
function song(names: string[], change: (made: Made) => void = () => {}): Made {
  const made: Made = { plan: { tempo: [[0, null, 120, 120, 0]], length: 24, channels: [], master: names.length, edges: [], plugins: [], tracks: [] }, sources: [] };
  const add = (id, module, params, more = {}) => { made.sources.push({ id, module, params, ...more }); made.plan.plugins.push({}); return made.sources.length - 1; };
  names.forEach((name, i) => {
    const source = add(`${name}/instrument`, tone, { level: 0.1, wave: 0 }), insert = add(`${name}/echo`, echo, { time: 0.1, feedback: 0.4, mix: 0.3 });
    made.plan.channels.push({ id: name, source, inserts: [insert] });
    made.plan.edges.push({ id: name, from: i, to: names.length });
    // Long notes, so that every edit falls into one.
    made.plan.tracks.push({ id: name, instrument: source, channel: i, notes: Array.from({ length: 8 }, (_, k) => [k * 3, 2.9, 45 + ((name.charCodeAt(0) * 5 + k * 7) % 24), 0.5, 0xffff, 0, []]) });
  });
  made.plan.channels.push({ id: "master" });
  made.add = add;
  change(made);
  return made;
}
const placed = (made, memory) => made.sources.map((x) => (typeof x.module === "string" ? x : { memory, ...x }));
const e = await createEngine({ alone: ALONE, engine, relay, workers: 4 });
const wait = async (done) => { for (const end = performance.now() + 15000; !done(); await new Promise((r) => setTimeout(r, 2))) if (performance.now() > end) throw new Error("the song did not play on"); };
async function rendered(made, memory = "shared", options = {}) {
  const s = await e.load(made.plan, placed(made, memory)), out = [];
  await s.render({ ...options, onBlock: (l) => out.push(...l) });
  await s.dispose();
  return out;
}
async function playing(made: Made, memory: string, options?: { at?: number; loop?: [number, number] | null; frames?: number }) {
  const s = await e.load(made.plan, placed(made, memory), { mode: "realtime" }), context = output();
  const node: any = await s.connect(context), { heard } = node;
  node.song = s;
  await s.play(options);
  const until = (sample) => wait(() => s.status().position >= sample);
  await until((options?.at ?? 0) + 12000);
  return { s, heard, until, context };
}
const step = (samples) => { let m = 0; for (let i = 1; i < samples.length; i++) m = Math.max(m, Math.abs(samples[i] - samples[i - 1])); return m; };
/** Whether `heard` begins with the samples of `expected`, apart from the wait before the start. */
function same(heard, expected, from = 0) {
  const first = (l) => l.findIndex((v) => v !== 0), [a, b] = [first(heard), first(expected)], n = heard.length - a;
  for (let i = from; i < n && b + i < expected.length; i++) if (heard[a + i] !== expected[b + i]) return i;
  return true;
}

const names = ["a", "b", "c", "d"], base = song(names), whole = await rendered(base);
const jobs = [];
for (const memory of ["shared", "isolated"]) jobs.push((async () => {
  {
    // Nothing that sounds now is edited, so every sample stays the same.
    const later = song(names, ({ plan }) => { plan.tracks[1].notes[1][2] += 5; plan.tracks[2].notes.splice(1, 1); });
    const { s, heard, until } = await playing(base, memory);
    const started = performance.now();
    await s.update(later.plan, placed(later, memory));
    const ms = performance.now() - started;
    await until(110000);
    const where = same(heard, await rendered(later, memory));
    check(`${memory}: notes edited ahead of time are played and the rest is identical`, where === true && steady(s), `${where}, ${ms.toFixed(0)} ms, ${s.status().underruns} underruns`);
    const broken = song(names, ({ plan }) => { plan.edges.push({ id: "x", from: 0, to: 0 }); });
    const messages = [];
    for (const bad of [broken, song(names, ({ sources }) => { sources[0].params.nonsense = 1; }), song([...names, "e"], ({ sources }) => { sources[8].preset = "missing"; })]) messages.push(await s.update(bad.plan, placed(bad, memory)).then(() => "accepted", (x) => x.message));
    const at = s.status().position;
    await until(at + 20000);
    check(`${memory}: an edit with an error leaves the song playing`, /feeds back.*nonsense.*missing/.test(messages.join()) && same(heard, await rendered(later, memory)) === true && steady(s), messages.join("; "));
    await s.dispose();
  }
  {
    // Everything at once: a parameter, the mix, a removed and an added track, a new kind of plugin and an effect with latency.
    const { s, heard, until } = await playing(base, memory);
    const edits = [
      song(names, ({ sources }) => { sources[0].params.level = 0.02; sources[3].params.mix = 0.9; }),
      song(names, ({ sources, plan }) => { sources[2].params.wave = 1; plan.channels[0].gain = -9; plan.channels[3].balance = -0.5; }),
      song(["a", "c", "d", "e"]),
      song(["a", "c", "d", "e"], ({ sources }) => { sources[2] = { id: "c/synth", module: synth, preset: "warm_pad" }; }),
      song(["a", "c"], ({ plan, sources, add }) => { plan.channels[2].inserts = [add("limit", "builtin:soraoto/master-limiter", { ceiling: -3 })]; sources[2] = { id: "c/drums", module: drum, preset: "studio" }; plan.tracks[1].notes = [[23, 0.1, 36, 0.7, 0xffff, 0, []]]; }),
      base,
    ];
    // Largest step of each song that plays without an edit.
    let slowest = 0, jump = 0;
    for (const x of edits) {
      // The drums start later.
      jump = Math.max(jump, step(await rendered(x, memory, { frames: 130000 })));
      const t = performance.now();
      await s.update(x.plan, placed(x, memory));
      slowest = Math.max(slowest, performance.now() - t);
      await until(s.status().position + 14000);
    }
    const { faults, underruns } = s.status(), steps = step(heard);
    check(`${memory}: edits of every kind do not click`, faults === 0 && steady(s) && steps < jump * 1.05, `${underruns} underruns, slowest ${slowest.toFixed(0)} ms, steps ${steps.toFixed(4)}, without edits ${jump.toFixed(4)}`);
    check(`${memory}: no trap`, (await s.dispose()).length === 0);
  }
  {
    // The kick goes to a bus, to another one and back, while it sounds.
    const beat = (to?: number): Made => ({
      sources: [{ id: "drums", module: drum, preset: "studio" }],
      plan: {
        tempo: [[0, null, 120, 120, 0]], length: 24, master: 3, plugins: [to === undefined ? {} : { outputs: [3] }],
        channels: ["drums", "one", "two", "master"].map((id, i) => ({ id, ...(!i && { source: 0 }) })),
        edges: [0, 1, 2].map((from) => ({ id: `m${from}`, from, to: 3 })).concat(to === undefined ? [] : [{ id: "kick", from: 0, output: 3, to } as any]),
        tracks: [{ id: "drums", instrument: 0, channel: 0, notes: Array.from({ length: 48 }, (_, k) => [k / 2, 0.1, 36, 0.7, 0xffff, 0, []]) }],
      },
    });
    const { s, heard, until } = await playing(beat(), memory), loud: number[] = [];
    for (const to of [1, 2, undefined, 2, undefined]) {
      const next = beat(to);
      await s.update(next.plan, placed(next, memory));
      // A kick comes every 12,000 samples. No two of them are the same, but one that is missing or sounds twice is far off.
      await until(s.status().position + 26000);
      loud.push(Math.max(...heard.slice(-12000).map(Math.abs)));
    }
    const { faults } = s.status();
    check(`${memory}: an output that goes elsewhere is heard on`, faults === 0 && steady(s) && Math.min(...loud) > 0.7 * Math.max(...loud) && Math.max(...loud) > 0.05, `${loud.map((x) => x.toFixed(3)).join(" ")}, ${s.status().underruns} underruns`);
    check(`${memory}: and nothing of it traps`, (await s.dispose()).length === 0);
  }
})());

jobs.push((async () => {
  // The end of the lap lies in what is computed before the edit, and with one thread in the part that the output does not have yet.
  const { s, heard, context } = await playing(base, "shared", { at: ALONE ? 18000 : 40000, loop: [0, 60000] });
  const slow = song(names, ({ plan }) => { plan.tempo = [[0, null, 60, 60, 0]]; });
  // Every return to the start that is seen from the edit on, until two laps have ended after it.
  const returns: { from: number; to: number; missed: number }[] = [];
  let edited = false, left = 2, last = { beat: s.beatAt(s.status().position), time: context.currentTime }, lowest = last.beat, highest = last.beat;
  const update = s.update(slow.plan, placed(slow, "shared")).then(() => { edited = true; });
  await wait(() => {
    const beat = s.beatAt(s.status().position), time = context.currentTime;
    [lowest, highest] = [Math.min(lowest, beat), Math.max(highest, beat)];
    if (beat < last.beat - 1) {
      // The beats of the loop that nobody saw, less those that were played since the last look, at two per second at most.
      returns.push({ from: last.beat, to: beat, missed: 2.5 - last.beat + beat - (time - last.time) * 2 });
      if (edited) left--;
    }
    if (beat !== last.beat) last = { beat, time };
    return !left;
  });
  await update;
  check("a new tempo keeps the place and the loop", returns.every((r) => r.missed < 0.1) && lowest > -0.01 && highest < 2.51 && steady(s) && Math.max(...heard.slice(-20000)) > 0.02, `returns ${returns.map((r) => `${r.from.toFixed(2)} to ${r.to.toFixed(2)}`).join(", ")}, beats ${lowest.toFixed(2)} to ${highest.toFixed(2)}, ${s.status().underruns} underruns, peak ${Math.max(...heard.slice(-20000)).toFixed(3)}`);
  await s.dispose();
})());

jobs.push((async () => {
  const { s, heard, context, until } = await playing(base, "shared");
  const fewer = song(["a", "b"]);
  await s.stop();
  await s.update(fewer.plan, placed(fewer, "shared"));
  const silent = heard.length;
  await new Promise((r) => setTimeout(r, 50));
  check("a stopped song stays silent when it is edited", heard.length > silent && Math.max(...heard.slice(silent)) === 0);
  heard.length = 0;
  await s.play();
  await until(60000);
  check("and plays the edited song", same(heard, await rendered(fewer)) === true);
  context.state = "suspended";
  await s.update(base.plan, placed(base, "shared"));
  context.state = "running";
  const at = s.status().position;
  await until(at + 20000);
  check("a suspended output goes on with the edited song", at > 50000 && steady(s), `at ${at}`);
  // Up to the end, which moves.
  const short = song(names, ({ plan }) => { plan.length = 3; });
  await s.play({ at: 24000 });
  await until(30000);
  await s.update(short.plan, placed(short, "shared"), { tail: 12000 });
  await wait(() => s.status().finished);
  check("the edited song ends at its own end", Math.abs(s.status().position - 84000) < 256, `at ${s.status().position}`);
  await s.dispose();
})());

jobs.push((async () => {
  const s = await e.load(base.plan, placed(base, "isolated")), uses = [];
  for (let i = 0; i < 180; i++) {
    const x = [song([...names, "e"], ({ sources }) => { sources[0].params.wave = i % 4 ? 0 : 1; }), song(["a", "b"]), base][i % 3];
    await s.update(x.plan, placed(x, i % 2 ? "isolated" : "shared"));
    uses.push(s.memoryUse[0]);
  }
  check("memory does not grow with the number of edits", Math.max(...uses.slice(90)) <= Math.max(...uses.slice(0, 90)), `${(uses[0] / 1e6).toFixed(1)} to ${(uses.at(-1) / 1e6).toFixed(1)} MB`);
  const out = [];
  await s.render({ onBlock: (l) => out.push(...l) });
  check("an edited song renders the same samples", out.every((v, i) => v === whole[i]));
  await s.dispose();
})());
jobs.push((async () => {
  // Stopping and playing again right after edits, with and without a change of notes.
  for (const next of [base, song(names, ({ plan, sources }) => { plan.tracks[0].notes.splice(0, 1); sources[3].params.mix = 0.6; })]) {
    const { s, heard, until } = await playing(base, "shared");
    await s.update(next.plan, placed(next, "shared"));
    await s.stop();
    heard.length = 0;
    await s.play();
    await until(50000);
    // A changed parameter now follows a curve, which may take another way to the same value.
    const expected = await rendered(next), first = heard.findIndex((v) => v !== 0), from = expected.findIndex((v) => v !== 0);
    const most = heard.slice(first).reduce((m, v, i) => Math.max(m, Math.abs(v - expected[from + i])), 0);
    check(`playing again after an edit${next === base ? "" : " of notes and an effect"}`, first >= 0 && most < 1e-3, `differs by ${most}`);
    await s.dispose();
  }
})());
// The state and the files of a plugin (spec §70.5 to §70.7).
const POINTS = 32, square = Array.from({ length: POINTS }, (_, i) => (i < POINTS / 2 ? 0.5 : -0.5)), quiet = square.map((v) => v / 2);
const state = (wave: number[], more = {}) => encode({ wave: wave.map((v) => new Float(v)), ...more });
/** One long note, and with `second` another one. */
const drawn = (more: object, second = true) => {
  const made: Made = { plan: { tempo: [[0, null, 120, 120, 0]], length: 12, channels: [{ id: "a", source: 0 }, { id: "master" }], master: 1, edges: [{ id: "a", from: 0, to: 1 }], plugins: [{}], tracks: [] }, sources: [{ id: "a/instrument", module: sketch, params: { level: 0.5, release: 0.05 }, ...more }] };
  made.plan.tracks.push({ id: "a", instrument: 0, channel: 0, notes: [[0, 4, 45, 1, 0xffff, 0, []], ...(second ? [[6, 4, 45, 1, 0xffff, 0, []]] : [])] });
  return made;
};
const peak = (samples: number[]) => samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
jobs.push((async () => {
  for (const memory of ["shared", "isolated"]) {
    const a = await rendered(drawn({ state: state(square) }), memory), b = await rendered(drawn({ state: state(quiet) }), memory), none = await rendered(drawn({}), memory);
    check(`${memory}: a state changes the sound`, peak(a) > 0.1 && a.every((v, i) => Math.abs(v - 2 * b[i]) < 1e-6) && none.some((v, i) => Math.abs(v - a[i]) > 0.01));
    let loads = 0;
    const bytes = new Uint8Array(new Float32Array(square).buffer), file = { name: "take.bin", size: bytes.length, sha256: "0".repeat(64), body: async () => { loads++; return new Blob([bytes]); } };
    const c = await rendered(drawn({ state: state(quiet, { take: "take.bin" }), files: [file] }), memory);
    check(`${memory}: a plugin reads its file`, loads === 1 && c.every((v, i) => v === a[i]));
    // The last 32 bytes of the file of a user are the wave, as whole numbers around 128.
    const model = { name: "m.bin", slot: "models", size: 40, sha256: "1".repeat(64), body: async () => new Blob([Uint8Array.from([...Array(8).fill(9), ...square.map((v) => 128 + v * 128)])]) };
    const m = await rendered(drawn({ state: state(quiet, { model: "m.bin" }), files: [model] }), memory);
    check(`${memory}: a plugin reads a file of the user`, m.every((v, i) => v === a[i]));
    const elsewhere = await rendered(drawn({ state: state(quiet, { model: "m.bin" }), files: [{ ...model, slot: "others" }] }), memory).then(() => "", (error) => error.message);
    check(`${memory}: a place that the plugin does not have is refused`, /control failed \(-1\)/.test(elsewhere), elsewhere);
    const failure = async (more: object) => rendered(drawn(more), memory).then(() => "", (error) => error.message);
    const missing = await failure({ state: state(quiet, { take: "take.bin" }) }), wrong = await failure({ state: encode({ wave: [] }) }), lost = await failure({ state: state(quiet), files: [{ ...file, body: async () => { throw new Error("no such file"); } }] });
    check(`${memory}: a state without its file, a wrong state and a lost file are refused`, !!missing && !!wrong && lost === "no such file", [missing, wrong, lost].join("; "));
  }
})());
jobs.push((async () => {
  for (const memory of ["shared", "isolated"]) {
    const first = drawn({ state: state(square) }), next = drawn({ state: state(quiet) }), { s, heard, until } = await playing(first, memory);
    await until(24000);
    await s.update(next.plan, placed(next, memory));
    const at = s.status().position;
    await until(190000);
    const loud = await rendered(first, memory), from = heard.findIndex((v) => v !== 0) - loud.findIndex((v) => v !== 0), song = heard.slice(from);
    const same = song.slice(0, 94000).every((v, i) => Math.abs(v - loud[i]) < 1e-6), later = peak(song.slice(150000, 180000)) / peak(loud.slice(150000, 180000));
    check(`${memory}: a note rings on with the old state and the next one has the new state`, at < 90000 && same && Math.abs(later - 0.5) < 0.01 && steady(s), `edited before ${at}, then ${later.toFixed(2)} of the level`);
    await s.dispose();
  }
})());
await Promise.all(jobs);
process.exitCode = failed ? 1 : 0;
