// Measures the mix of songs without playing them: loudness of the song, its sections and each track alone, peaks and
// the share of five frequency bands. node scripts/measure.mjs [--tracks] [--wav=folder] song.soraoto …
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../../engine/compiler/index.mjs";
import { buildPlan } from "../../engine/compiler/plan.mjs";
import { createEngine, descriptorOf } from "../../engine/host/engine.mjs";
import { chooseInstrument } from "../src/js/instruments.mjs";
import { modules } from "./files.mjs";

const RATE = 48000, root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BANDS = [["<120", 0, 120], ["-400", 120, 400], ["-2k", 400, 2000], ["-6k", 2000, 6000], [">6k", 6000, 20000]];
const db = (power) => (power > 0 ? 10 * Math.log10(power) : -Infinity), show = (v) => (Number.isFinite(v) ? v.toFixed(1) : "-").padStart(6);

function filter(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
function pass(high, hz) {
  const w = 2 * Math.PI * hz / RATE, c = Math.cos(w), alpha = Math.sin(w) / Math.SQRT2, a0 = 1 + alpha, k = high ? (1 + c) / 2 : (1 - c) / 2;
  return [k / a0, (high ? -2 : 2) * k / a0, k / a0, -2 * c / a0, (1 - alpha) / a0];
}
/** ITU-R BS.1770: weighting for 48 kHz, and the power of 400 ms blocks every 100 ms. */
const weigh = (x) => filter(filter(x, [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]), [1, -2, 1, -1.99004745483398, 0.99007225036621]);
function blocks(channels) {
  const out = [], step = RATE / 10, sums = channels.map((x) => Array.from({ length: Math.floor(x.length / step) }, (_, i) => x.subarray(i * step, (i + 1) * step).reduce((s, v) => s + v * v, 0)));
  for (let i = 0; i + 4 <= sums[0].length; i++) out.push(sums.reduce((t, s) => t + s[i] + s[i + 1] + s[i + 2] + s[i + 3], 0) / (4 * step));
  return out;
}
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
function loudness(list) {
  const loud = list.filter((p) => db(p) - 0.691 > -70);
  if (!loud.length) return -Infinity;
  const gate = db(mean(loud)) - 10;
  return db(mean(loud.filter((p) => db(p) > gate))) - 0.691;
}

const engineModules = Object.fromEntries([...modules].map(([served, file]) => [served, new WebAssembly.Module(readFileSync(path.join(root, file)))]));
const engine = await createEngine({ engine: engineModules["wasm/engine.wasm"], relay: engineModules["wasm/relay.wasm"], sampleRate: RATE, workers: 4 });
const load = (module) => {
  if (module.startsWith("builtin:")) return { module, descriptor: engine.builtins.get(module) };
  const own = engineModules[module.replace("../", "")];
  return { module: own, descriptor: descriptorOf(own), memory: "shared" };
};

const options = process.argv.slice(2).filter((a) => a.startsWith("--")), files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const folder = options.find((o) => o.startsWith("--wav="))?.slice(6);
for (const file of files) {
  const ir = compile(readFileSync(file, "utf8")), problems = ir.diagnostics.filter((d) => d.kind !== "info");
  console.log(`\n${ir.title}`);
  for (const p of problems) console.log(`  ${p.kind}: ${p.message}`);
  if (problems.some((p) => p.kind === "error")) { process.exitCode = 1; continue; }
  const { plan, sources, tracks, warnings } = await buildPlan(ir, { load, choose: chooseInstrument });
  for (const w of warnings) console.log(`  warning: ${w}`);
  const song = await engine.load(plan, sources);
  const render = async (song, from = 0, frames = Math.ceil((song.length + 3 * RATE) / 128) * 128) => {
    const x = [new Float32Array(frames), new Float32Array(frames)];
    let at = 0;
    await song.render({ at: from, frames, onBlock(l, r) { x[0].set(l, at); x[1].set(r, at); at += 128; } });
    return x;
  };
  const x = await render(song), power = blocks(x.map(weigh)), peak = Math.max(...x.map((c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
  const bands = BANDS.map(([, lo, hi]) => x.reduce((t, c) => { let y = c; if (lo) y = filter(filter(y, pass(true, lo)), pass(true, lo)); if (hi < 20000) y = filter(filter(y, pass(false, hi)), pass(false, hi)); return t + y.reduce((s, v) => s + v * v, 0); }, 0));
  const total = bands.reduce((a, b) => a + b, 0), side = db(x[0].reduce((s, v, i) => s + (v - x[1][i]) ** 2, 0) / x[0].reduce((s, v, i) => s + (v + x[1][i]) ** 2, 0));
  console.log(`  ${(song.length / RATE).toFixed(0)} s, ${show(loudness(power)).trim()} LUFS, peak ${show(db(peak * peak)).trim()} dBFS, side/mid ${side.toFixed(1)} dB`);
  console.log(`  bands    ${BANDS.map(([name], i) => `${name}${show(db(bands[i] / total))}`).join("  ")}`);
  const spans = ir.structure.map((s) => [s.name, song.sampleAt(s.startBeat) / RATE * 10, song.sampleAt(s.endBeat) / RATE * 10]);
  const each = (p) => spans.map(([, a, b]) => show(loudness(p.slice(Math.round(a), Math.round(b) - 3)))).join("");
  console.log(`  ${"section".padEnd(14)}${spans.map(([n]) => n.slice(0, 5).padStart(6)).join("")}\n  ${"song".padEnd(14)}${each(power)}`);
  // Only the middle 6 s of every section, as a render for every track takes long. Instruments without notes sleep.
  if (options.includes("--tracks")) for (const name of new Set(tracks)) {
    const alone = await engine.load({ ...plan, tracks: plan.tracks.map((t, i) => (tracks[i] === name ? t : { ...t, notes: [] })) }, sources), levels = [];
    for (const [, a, b] of spans) {
      const frames = Math.floor(Math.min(6 * RATE, (b - a) * RATE / 10) / 128) * 128;
      levels.push(show(loudness(blocks((await render(alone, Math.round((a + b) / 20 * RATE - frames / 2), frames)).map(weigh)))));
    }
    console.log(`  ${name.padEnd(14)}${levels.join("")}`);
    await alone.dispose();
  }
  if (folder) {
    const n = Math.round(x[0].length), out = Buffer.alloc(44 + 4 * n);
    out.write("RIFF", 0); out.writeUInt32LE(36 + 4 * n, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(RATE, 24); out.writeUInt32LE(4 * RATE, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(4 * n, 40);
    for (let i = 0; i < n; i++) x.forEach((c, k) => out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(c[i] * 32767))), 44 + 4 * i + 2 * k));
    writeFileSync(path.join(folder, `${path.basename(file, ".soraoto")}.wav`), out);
  }
  const { faults, faulty } = song.status();
  if (faults) { console.log(`  ${faulty} failed`); process.exitCode = 1; }
  await song.dispose();
}
