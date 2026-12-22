#!/usr/bin/env node
'use strict';
// Benchmarks the Issue #7 key-owned bank kernel. Emits its own hashes and flags.
const { execFileSync, spawnSync } = require('node:child_process');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const src = path.join(__dirname, 'issue7-v3-keybank-cpu-kernel.c');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'issue7-keybank-'));
const nflags = ['-std=gnu11', '-O3', '-ffp-contract=fast'];
const wflags = ['--target=wasm32-unknown-unknown', '-std=gnu11', '-O3', '-msimd128', '-nostdlib', '-Wl,--no-entry', '-Wl,--export=bench_reset', '-Wl,--export=bench_add_string', '-Wl,--export=bench_start', '-Wl,--export=bench_run', '-Wl,--export=bench_sum', '-Wl,--export=bench_state_bytes'];
const f1 = (m) => 440 * 2 ** ((m - 69) / 12), lanes = (m) => (m < 36 ? 1 : m < 48 ? 2 : 3);
const B = (m) => Math.exp(0.0912944 * m - 13.673026) + Math.exp(-0.0992597 * m - 6.4708604);
const count = (m, b, fc) => { let n = 0; while ((n + 1) * f1(m) * Math.sqrt((1 + b * (n + 1) ** 2) / (1 + b)) < fc) n++; return n; };
// Free modes per core sample are capped; the lowest 32 keys are struck. One frequency cutoff is lowered until the total fits: first for
// unstruck undamped keys, then for all keys.
const BUDGET = 11000, STRUCK = (m) => m < 53;
function build(fs_, b0, pedal, cutS, cutU) { const r = []; for (let m = 21; m <= 108; m++) for (let l = 0; l < lanes(m); l++) {
  const top = Math.min(20000, 0.45 * fs_), s = STRUCK(m), all = count(m, b0 ? 0 : B(m), top);
  const n = !s && !pedal ? Math.min(2, all) : Math.max(Math.min(2, all), count(m, b0 ? 0 : B(m), Math.min(top, s ? cutS : cutU)));
  r.push([n, 2 * Math.PI * f1(m) / fs_ * (b0 ? 1 : 0.8), l ? 0 : 1, m < 48 ? 1 : m < 72 ? 2 : 4]); } return r; }
const total = (w) => w.reduce((a, r) => a + r[0], 0);
function workload(fs_, b0, pedal) { let cs = 20000, cu = 20000, w = build(fs_, b0, pedal, cs, cu);
  while (total(w) > BUDGET) { if (pedal && cu > 2000) cu -= 100; else cs -= 100; w = build(fs_, b0, pedal, cs, cu); }
  w.cutoffs = { struck_hz: cs, unstruck_hz: pedal ? cu : null }; return w; }
async function main() {
  const cores = process.argv[2] ? [Number(process.argv[2])] : [44100, 48000], out = path.join(tmp, 'n'), wasm = path.join(tmp, 'w.wasm');
  execFileSync('clang', [...nflags, src, '-o', out]); execFileSync('clang', [...wflags, src, '-o', wasm]);
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasm), {}); const x = instance.exports, rows = [];
  const stats = (a) => { const s = [...a].sort((p, q) => p - q); return { median_ms: s[s.length >> 1], p90_ms: s[Math.ceil(s.length * 0.9) - 1] }; };
  for (const c of cores) for (const [name, b0, full] of [['nominal B, dampers down', false, false], ['nominal B, pedal down', false, true], ['B=0, dampers down', true, false], ['B=0, pedal down', true, true]])
    for (const [contacts, first] of [[0, 0], [10, 0], [32, 0], [32, 56]]) {
      const w = workload(c, b0, full), n = 128, warm = 200, blocks = 200, deadline = 1000 * n / c;
      const native = spawnSync(out, { input: `${contacts} ${first} ${n} ${warm + blocks} ${w.length}\n${w.map((r) => r.join(' ')).join('\n')}\n`, encoding: 'utf8' });
      if (native.status !== 0) throw new Error('native benchmark failed');
      const nat = native.stdout.split('\n')[0].trim().split(' ').map(Number).slice(warm);
      x.bench_reset(); for (const row of w) x.bench_add_string(...row); x.bench_start(contacts, first); const ws = [];
      for (let i = 0; i < warm + blocks; i++) { const t0 = performance.now(); x.bench_run(n); if (i >= warm) ws.push(performance.now() - t0); }
      if (!Number.isFinite(x.bench_sum())) throw new Error('nonfinite kernel state');
      const N = stats(nat), W = stats(ws);
      rows.push({ core_rate_hz: c, workload: name, contacts, contact_keys: contacts ? (first ? 'MIDI 77-108' : 'MIDI 21-108 spread') : 'none', modes: total(w), cutoffs: w.cutoffs, block_samples: n, deadline_ms: deadline, native: { ...N, load_p90: N.p90_ms / deadline }, wasm_simd128: { ...W, load_p90: W.p90_ms / deadline } });
    }
  console.log(JSON.stringify({ title: 'Issue #7 v3 key-owned modal bank CPU benchmark', kernel_sha256: sha(src), runner_sha256: sha(__filename), cpu: os.cpus()[0].model, node: process.version, compiler: execFileSync('clang', ['--version'], { encoding: 'utf8' }).split('\n')[0], native_flags: nflags, wasm_flags: wflags, mode_and_string_bytes: x.bench_state_bytes(), method: '200 warm-up and 200 measured blocks per row; nearest-rank p90', scope: 'whole engine-9 mechanical core with 4 bridge iterations, 4+1+1+1 Newton iterations and key-local substeps held for every sample (real contacts last 1-5 ms); excludes output filters, resampler, longitudinal modes, other engines and host overhead', rows }, null, 2));
}
main().finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
