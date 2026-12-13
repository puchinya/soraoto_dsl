#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '../../../../../../');
const PRESETS = path.join(__dirname, '../../presets.json');
const SOURCE = path.join(__dirname, 'issue7-v3-cpu-kernel.c');
const EXPECTED_PRESETS_SHA256 = 'df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba';
const VOICES = 32;
const HOST_BLOCK_FRAMES = 128;

function run(file, args, options = {}) {
  const result = spawnSync(file, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${file} ${args.join(' ')} failed (${result.status}):\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function modeCount(f1, b, cutoff) {
  let count = 0;
  while ((count + 1) * f1 * Math.sqrt((1 + b * (count + 1) ** 2) / (1 + b)) < cutoff) count++;
  return count;
}

function writeProfileHeader(profile, tempDir) {
  const modes = profile.soundboard.modes;
  if (modes.length !== 24) throw new Error(`expected 24 pinned board modes, got ${modes.length}`);
  const fields = ['zone_b', 'zone_m', 'zone_t'];
  const arrays = [
    `static const double issue7_board_frequency_hz[24] = {${modes.map((m) => Number(m.frequency_hz)).join(',')}};`,
    `static const double issue7_board_q[24] = {${modes.map((m) => Number(m.q)).join(',')}};`,
    `static const double issue7_board_zone_shape[3][24] = {${fields.map((field) => `{${modes.map((m) => Number(m[field])).join(',')}}`).join(',')}};`,
    `static const double issue7_board_size_scale_max = ${Number(profile.soundboard.size_scale_max)};`,
  ];
  const header = path.join(tempDir, 'issue7_v3_cpu_profile.h');
  fs.writeFileSync(header, `${arrays.join('\n')}\n`);
  return header;
}

function quantile(sorted, q) {
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
}

function summarize(samples, checksum, backend, config) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    backend,
    host_rate_hz: config.host,
    oversampling: config.oversampling,
    internal_rate_hz: config.host * config.oversampling,
    inharmonicity_b: config.b,
    modes_per_voice: config.modes,
    voices: VOICES,
    host_block_frames: HOST_BLOCK_FRAMES,
    internal_mode_updates_per_block: config.modes * VOICES * HOST_BLOCK_FRAMES * config.oversampling,
    deadline_ms: 1000 * HOST_BLOCK_FRAMES / config.host,
    median_block_ms: quantile(sorted, 0.5),
    p90_block_ms: quantile(sorted, 0.9),
    samples_ms: samples,
    checksum,
  };
}

function runNative(binary, config) {
  const stdout = run(binary, [String(config.host), String(config.oversampling), String(config.b), String(config.modes)]);
  const raw = JSON.parse(stdout.trim());
  return summarize(raw.samples_ms, raw.checksum, 'native-arm-simd', config);
}

async function runWasm(bytes, config) {
  const imports = { env: {
    exp: Math.exp,
    exp2: (x) => Math.pow(2, x),
    sqrt: Math.sqrt,
    tan: Math.tan,
    sin: Math.sin,
    cos: Math.cos,
  } };
  const { instance } = await WebAssembly.instantiate(bytes, imports);
  const e = instance.exports;
  e.bench_prepare(config.modes, config.oversampling, config.host, config.b, VOICES);
  for (let i = 0; i < 3; i++) e.bench_run_block(HOST_BLOCK_FRAMES);
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const t0 = performance.now();
    e.bench_run_block(HOST_BLOCK_FRAMES);
    samples.push(performance.now() - t0);
  }
  return summarize(samples, e.bench_checksum(), 'wasm-simd128', config);
}

async function main() {
  const presetsBytes = fs.readFileSync(PRESETS);
  const presetHash = sha256(presetsBytes);
  if (presetHash !== EXPECTED_PRESETS_SHA256) throw new Error(`pinned presets SHA mismatch: ${presetHash}`);
  const profile = JSON.parse(presetsBytes).concert_grand.engine_config;
  if (profile.revision !== 5) throw new Error(`expected rev5 profile, got ${profile.revision}`);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'issue7-v3-cpu-'));
  writeProfileHeader(profile, tempDir);
  const native = path.join(tempDir, 'issue7-v3-cpu-native');
  const wasm = path.join(tempDir, 'issue7-v3-cpu.wasm');
  run('rtk', ['clang', '-O3', '-march=native', '-ffp-contract=fast', SOURCE,
    '-I', tempDir, '-lm', '-o', native]);
  run('rtk', ['clang', '--target=wasm32-unknown-unknown', '-O3', '-msimd128',
    '-DISSUE7_WASM_SIMD', '-D__wasm__', '-nostdlib', SOURCE, '-I', tempDir,
    '-Wl,--no-entry', '-Wl,--allow-undefined', '-Wl,--export-memory',
    '-Wl,--initial-memory=8388608', '-Wl,--max-memory=8388608',
    '-Wl,--export=bench_prepare', '-Wl,--export=bench_run_block',
    '-Wl,--export=bench_checksum', '-o', wasm]);
  const wasmBytes = fs.readFileSync(wasm);

  const f1 = 440 * 2 ** ((21 - 69) / 12);
  const configs = [];
  for (const [host, oversampling] of [[48000, 2], [192000, 1], [192000, 4]]) {
    const cutoff = 0.43 * host * oversampling;
    for (const b of [0, 0.02]) {
      configs.push({ host, oversampling, b,
        modes: modeCount(f1, b, cutoff),
      });
    }
  }

  const results = [];
  let firstMiss = null;
  for (const config of configs) {
    const backends = [];
    backends.push(runNative(native, config));
    backends.push(await runWasm(wasmBytes, config));
    results.push(...backends);
    const failed = backends.find((x) => x.p90_block_ms > x.deadline_ms);
    if (failed) {
      firstMiss = { backend: failed.backend, host_rate_hz: failed.host_rate_hz,
        oversampling: failed.oversampling, inharmonicity_b: failed.inharmonicity_b,
        p90_block_ms: failed.p90_block_ms, deadline_ms: failed.deadline_ms };
      break;
    }
  }
  const completed = new Set(results.map((x) => `${x.host_rate_hz}x${x.oversampling}:B=${x.inharmonicity_b}`));
  const remaining = configs.filter((x) => !completed.has(`${x.host}x${x.oversampling}:B=${x.b}`));
  const report = {
    title: 'Issue #7 v3 bounded recurrence CPU feasibility benchmark',
    source_sha256: sha256(fs.readFileSync(SOURCE)),
    pinned_rev5_presets_sha256: presetHash,
    host: { platform: process.platform, arch: process.arch, cpu_model: os.cpus()[0]?.model || 'unknown' },
    compiler: run('rtk', ['clang', '--version']).split('\n')[0],
    coefficient_scope: 'MIDI 21, one lane, prewarped midpoint modal recurrence, representative string Q=18; profile board frequencies/Q and three-zone shapes; one shared reciprocal port gather/scatter path; no hammer contact, sympathetic modes, output chain, or production WASM plugin overhead',
    timing_method: '3 warm-up blocks and 9 measured fixed 128-host-frame blocks per backend/configuration; report median and p90; stop after first required configuration whose p90 exceeds its 128/host_rate deadline',
    configs: results,
    first_deadline_miss: firstMiss,
    not_run_after_first_miss: remaining.map((x) => ({ host_rate_hz: x.host, oversampling: x.oversampling,
      inharmonicity_b: x.b, modes_per_voice: x.modes, status: 'NOT RUN: stop after first demonstrated deadline miss' })),
    limitations: [
      'This is a SIMD lower-bound feasibility kernel for the full modal recurrence and three-port gather/scatter, not a production plugin or complete simultaneous implicit contact solve.',
      'The held damping value Q=18 is representative; damping-map correctness is checked separately by the double-precision discrete-pole fixture.',
      'A PASS here would not establish whole-plugin deadline acceptance. A miss establishes infeasibility for this full-order recurrence candidate because omitted plugin/contact work only adds cost.',
    ],
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
