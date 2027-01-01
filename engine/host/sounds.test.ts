// Every preset of the instruments and effects gives the samples recorded in sounds.json, and the synthesizer's
// presets are equally loud. After an intended change of a sound: node engine/host/sounds.test.ts --update
// With --isolated the instruments run in their own memory, which must not change a sample.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createEngine, descriptorOf } from "./engine.ts";
import { blocks, momentary } from "./loudness.ts";

const memory = process.argv.includes("--isolated") ? "isolated" : "shared";
const RATE = 48000, file = new URL("sounds.json", import.meta.url);
const module = (name) => new WebAssembly.Module(readFileSync(new URL(`../../build/engine/${name}.wasm`, import.meta.url)));
const [synth, drums] = ["soraoto-synth", "soraoto-drums"].map(module);
const engine = await createEngine({ engine: module("engine-wasm"), relay: module("relay"), sampleRate: RATE, workers: 1 });

/** One instrument, with an effect after it or not. One beat is a second. */
async function play({ instrument, preset, effect }, notes, seconds) {
  const sources: any[] = [{ module: instrument, preset, memory }, ...(effect ? [{ module: effect.id, preset: effect.preset }] : [])];
  const song = await engine.load({
    tempo: [[0, null, 60, 60, 0]], length: seconds, master: 1, plugins: sources.map(() => ({})),
    channels: [{ id: "a", source: 0, inserts: effect ? [1] : [] }, { id: "master" }], edges: [{ id: "e", from: 0, to: 1 }],
    tracks: [{ id: "a", instrument: 0, notes: notes.map(([beat, length, pitch]) => [beat, length, pitch, 0.7, 0xffff, 0, []]) }],
  }, sources);
  const out = [0, 1].map(() => new Float32Array(Math.ceil(seconds * RATE / 128) * 128));
  let at = 0;
  await song.render({ onBlock: (...block) => { block.forEach((x, c) => out[c].set(x, at)); at += 128; } });
  const { faults } = song.status();
  await song.dispose();
  if (faults) throw new Error(`${preset}: ${faults} faults`);
  return out;
}
const names = (module) => descriptorOf(module).factory_presets.map((p) => p.meta.name);
const bass = new Set(["acid_bass", "acoustic_bass", "picked_bass", "pluck_bass", "reese_bass", "round_bass", "sub_bass", "synth_bass", "contrabass", "finger_bass", "fretless_bass", "slap_bass", "tuba", "upright_bass"]);
const high = new Set(["glockenspiel", "piccolo", "xylophone"]);
const jobs = [
  ...names(synth).map((preset) => ({ name: `soraoto-synth ${preset}`, level: true, source: { instrument: synth, preset }, notes: (bass.has(preset) ? [28, 33, 38, 43] : high.has(preset) ? [79, 84, 91, 96] : [55, 60, 67, 72]).map((p, i) => [i * 1.5, 1, p]), seconds: 6 })),
  ...names(drums).map((preset) => ({ name: `soraoto-drums ${preset}`, source: { instrument: drums, preset }, notes: Array.from({ length: 48 }, (_, i) => [i / 8, 0.1, 35 + i]), seconds: 7 })),
  ...[...engine.builtins].flatMap(([id, d]) => (d.factory_presets?.length ? d.factory_presets.map((p) => p.meta.name) : [undefined]).map((preset) => ({ name: [id.slice(16), preset].filter(Boolean).join(" "), source: { instrument: drums, preset: "studio", effect: { id, preset } }, notes: [[0, 0.1, 36], [0.5, 0.1, 38], [1, 0.1, 49]], seconds: 3 }))),
];

const found = {}, levels = {};
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let job; (job = jobs.shift());) {
    const out = await play(job.source, job.notes, job.seconds), hash = createHash("sha256");
    for (const x of out) hash.update(new Uint8Array(x.buffer));
    found[job.name] = hash.digest("hex").slice(0, 16);
    if (!job.level) continue;
    const power = blocks(out);
    levels[job.name] = job.notes.reduce((sum, [beat]) => sum + momentary(Math.max(...power.slice(beat * 10, beat * 10 + 12))), 0) / job.notes.length;
  }
}));

let failed = 0;
const check = (name, bad) => { if (bad.length) failed++; console.log(`${bad.length ? "FAIL" : "PASS"} ${name}${bad.length ? `: ${bad.join(", ")}` : ""}`); };
if (process.argv.includes("--update") && memory === "shared") writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.entries(found).sort()), null, 1)}\n`);
const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
check(`${Object.keys(found).length} presets sound as recorded, ${memory}`, [...new Set([...Object.keys(kept), ...Object.keys(found)])].filter((n) => kept[n] !== found[n]));
check("the synthesizer's presets are equally loud, -27 LUFS", Object.entries<number>(levels).filter(([, l]) => Math.abs(l + 27) > 1.5).map(([n, l]) => `${n} ${l.toFixed(1)}`));
process.exitCode = failed ? 1 : 0;
