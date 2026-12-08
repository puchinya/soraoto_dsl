'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {PluginHarness, paramDef, normalize} = require('../../../../../test/helpers/plugin-harness.cjs');
const capture = require('./capture-grand-acoustic-diagnostics.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../../../../../');
const PRODUCT_PIN = '5492f7e866005c46ce0d357e46974e8ffbbf0a0a';
const SEED = 0x7f4a7c15;
const SAMPLE_RATE = 48000;
const BLOCK_FRAMES = 128;
const NOTE_SECONDS = 1.6;
const TOTAL_FRAMES = SAMPLE_RATE * NOTE_SECONDS;
const NOTE_OFF_FRAME = 28800;
const NOTE_ID = 1;
const BUILD_RELATIVE_WASM = path.join('plugins', 'dsp', 'super-synth', 'plugin.wasm');
const ZERO_PARAMETERS = Object.freeze({
  voice_drift: 0,
  lfo1_pitch: 0,
  chorus_mix: 0,
  sustain_pedal: 0,
  sostenuto_pedal: 0,
});
const PRODUCT_INPUTS = [
  'wasm/plugins/dsp/super-synth/src',
  'wasm/plugins/dsp/super-synth/presets.json',
  'wasm/plugins/dsp/super-synth/interface.soraoto',
  'wasm/CMakeLists.txt',
  'wasm/cmake/wasm_plugin.cmake',
  'wasm/cmake/wasm32-clang.cmake',
];
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256'), stream = fs.createReadStream(file);
    stream.on('data', bytes => hash.update(bytes));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
function git(args) {
  return execFileSync('rtk', ['git', ...args], {cwd: REPO_ROOT, encoding: 'utf8'}).trim();
}
function isoNow() { return new Date().toISOString(); }

function isWithinPath(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function validatePrivateTmpPath(target) {
  const absolute = path.resolve(target);
  const privateTmp = fs.realpathSync('/private/tmp');
  if (!isWithinPath(privateTmp, absolute)) throw new Error('OUTPUT_MUST_BE_UNDER_PRIVATE_TMP');
  const parent = path.dirname(absolute);
  if (!fs.existsSync(parent)) throw new Error('OUTPUT_PARENT_MUST_EXIST');
  const realParent = fs.realpathSync(parent);
  if (realParent !== parent || !isWithinPath(privateTmp, realParent)) throw new Error('OUTPUT_PATH_NON_CANONICAL');
  return absolute;
}

function buildCaseMatrix() {
  const cases = [];
  for (const pitch of [80, 81, 82, 92, 93, 94, 104, 105, 106]) {
    for (const velocity of [14, 54, 109]) {
      cases.push({
        id: `m${String(pitch).padStart(3, '0')}_v${String(velocity).padStart(3, '0')}`,
        pitchMidi: pitch,
        velocityInput: velocity,
        velocityNormalized: velocity / 127,
        velocityKind: 'midi-velocity-over-127',
        noteOnHostFrame: 0,
        noteOffHostFrame: NOTE_OFF_FRAME,
        heldFrames: TOTAL_FRAMES,
        events: [
          {kind: 1, noteId: NOTE_ID, pitch, velocity: velocity / 127, offset: 0, hostFrame: 0},
          {kind: 2, noteId: NOTE_ID, pitch, velocity: 0, offset: 0, hostFrame: NOTE_OFF_FRAME},
        ],
      });
    }
  }
  for (const velocity of [0.25, 0.55, 0.90]) {
    const label = String(Math.round(velocity * 100)).padStart(3, '0');
    cases.push({
      id: `m060_v${label}`,
      pitchMidi: 60,
      velocityInput: velocity,
      velocityNormalized: velocity,
      velocityKind: 'literal-normalized-velocity',
      noteOnHostFrame: 0,
      noteOffHostFrame: null,
      heldFrames: TOTAL_FRAMES,
      events: [{kind: 1, noteId: NOTE_ID, pitch: 60, velocity, offset: 0, hostFrame: 0}],
    });
  }
  return cases;
}

function validateCaseMatrix(cases) {
  const expected = buildCaseMatrix();
  if (!Array.isArray(cases) || cases.length !== 30) throw new Error('CASE_MATRIX_COUNT_MISMATCH');
  const ids = new Set(cases.map(item => item.id));
  if (ids.size !== 30) throw new Error('CASE_MATRIX_DUPLICATE');
  if (JSON.stringify(cases) !== JSON.stringify(expected)) throw new Error('CASE_MATRIX_NOT_AUTHORIZED');
  return true;
}

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!key.startsWith('--')) throw new Error(`UNEXPECTED_ARGUMENT:${key}`);
    if (Object.hasOwn(out, key)) throw new Error(`DUPLICATE_ARGUMENT:${key}`);
    out[key] = argv[++index];
    if (out[key] == null || String(out[key]).startsWith('--')) throw new Error(`MISSING_ARGUMENT_VALUE:${key}`);
  }
  const required = [
    '--production-build-dir', '--capture-build-dir', '--case-set', '--sample-rate', '--note-seconds',
    '--require-pcm-parity', '--max-render-executions', '--output',
  ];
  for (const key of required) if (!out[key]) throw new Error(`REQUIRED_ARGUMENT_MISSING:${key}`);
  if (out['--case-set'] !== 'review30' || Number(out['--sample-rate']) !== SAMPLE_RATE
      || Number(out['--note-seconds']) !== NOTE_SECONDS || out['--require-pcm-parity'] !== 'bitwise'
      || Number(out['--max-render-executions']) !== 60) throw new Error('CLI_ARGUMENTS_OUTSIDE_APPROVED_CONTRACT');
  return {
    productionBuildDir: path.resolve(out['--production-build-dir']),
    captureBuildDir: path.resolve(out['--capture-build-dir']),
    output: path.resolve(out['--output']),
    maxExecutions: Number(out['--max-render-executions']),
  };
}

function assertFreshOutput(output) {
  const absolute = validatePrivateTmpPath(output);
  const artifactRoot = `${absolute}.artifacts`;
  if (fs.existsSync(absolute) || fs.existsSync(`${absolute}.tmp`) || fs.existsSync(artifactRoot))
    throw new Error('OUTPUT_OR_ARTIFACT_ROOT_ALREADY_EXISTS');
  fs.mkdirSync(artifactRoot, {recursive: false, mode: 0o700});
  return {output: absolute, artifactRoot};
}

function cacheValues(buildDir) {
  const cacheFile = path.join(buildDir, 'CMakeCache.txt');
  if (!fs.existsSync(cacheFile)) throw new Error(`CMAKE_CACHE_MISSING:${buildDir}`);
  const values = {};
  for (const line of fs.readFileSync(cacheFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([^:#][^=]+):[^=]+=([\s\S]*)$/);
    if (match) values[match[1]] = match[2];
  }
  return {file: cacheFile, values};
}

function validateCache(cache, expected, name) {
  for (const [key, value] of Object.entries(expected)) {
    if (cache.values[key] !== value) throw new Error(`BUILD_OPTION_MISMATCH:${name}:${key}:${cache.values[key]}!=${value}`);
  }
}

function resolveBuildIdentity(buildDir, kind) {
  const wasmPath = path.join(buildDir, BUILD_RELATIVE_WASM);
  if (!fs.existsSync(wasmPath)) throw new Error(`BUILD_WASM_MISSING:${kind}:${wasmPath}`);
  const cache = cacheValues(buildDir);
  return {
    buildDir,
    wasmPath,
    wasmSha256: sha256(fs.readFileSync(wasmPath)),
    cmakeCacheSha256: sha256(fs.readFileSync(cache.file)),
    cmakeCache: Object.fromEntries(['CMAKE_C_COMPILER', 'CMAKE_C_COMPILER_ID', 'CMAKE_C_COMPILER_VERSION', 'CMAKE_C_FLAGS', 'CMAKE_EXE_LINKER_FLAGS']
      .map(key => [key, cache.values[key] ?? null])),
    options: Object.fromEntries(Object.keys(cache.values).filter(key => key.startsWith('SORAOTO_SUPERSYNTH_') || key === 'BUILD_TESTING')
      .sort().map(key => [key, cache.values[key]])),
  };
}

function configuredBuilds(args) {
  const productionCache = cacheValues(args.productionBuildDir);
  validateCache(productionCache, {
    BUILD_TESTING: 'OFF',
    SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS: 'OFF',
    SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE: 'OFF',
    SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS: 'OFF',
    SORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS: 'OFF',
  }, 'production');
  const captureCache = cacheValues(args.captureBuildDir);
  validateCache(captureCache, {
    BUILD_TESTING: 'ON',
    SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS: 'ON',
    SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE: 'ON',
    SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS: 'OFF',
    SORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS: 'OFF',
    SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS: 'OFF',
    SORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS: 'OFF',
  }, 'capture');
  return {
    production: resolveBuildIdentity(args.productionBuildDir, 'production'),
    capture: resolveBuildIdentity(args.captureBuildDir, 'capture'),
    toolchain: {path: 'wasm/cmake/wasm32-clang.cmake', sha256: sha256(fs.readFileSync(path.join(REPO_ROOT, 'wasm/cmake/wasm32-clang.cmake')))},
    cmakeVersion: execFileSync('rtk', ['cmake', '--version'], {cwd: REPO_ROOT, encoding: 'utf8'}).split(/\r?\n/, 1)[0],
  };
}

function changedProductInputs(head) {
  const output = execFileSync('rtk', ['git', 'diff', '--name-only', `${PRODUCT_PIN}..${head}`, '--', ...PRODUCT_INPUTS],
    {cwd: REPO_ROOT, encoding: 'utf8'}).trim();
  return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

function prepareHarness(harness) {
  const stopStatus = harness.e.soraoto_plugin_stop_processing() | 0;
  if (stopStatus !== 0) throw new Error(`PLUGIN_STOP_FOR_RESET_FAILED:${stopStatus}`);
  const resetStatus = harness.e.soraoto_plugin_reset() | 0;
  if (resetStatus !== 0) throw new Error(`PLUGIN_RESET_FAILED:${resetStatus}`);
  const startStatus = harness.e.soraoto_plugin_start_processing() | 0;
  if (startStatus !== 0) throw new Error(`PLUGIN_RESTART_AFTER_RESET_FAILED:${startStatus}`);
  harness.applyPreset('concert_grand');
  for (const [name, value] of Object.entries(ZERO_PARAMETERS)) {
    const definition = paramDef(harness.descriptor, name);
    if (!definition) throw new Error(`REQUIRED_CONTROL_MISSING:${name}`);
    harness.setPlain(name, value);
  }
  const snapshot = harness.controlQuery(4);
  const values = Array.isArray(snapshot.values) ? snapshot.values : [];
  const parameters = Object.fromEntries((harness.descriptor.parameters || []).map(def => {
    const entry = values.find(item => Number(item.parameter_id) === Number(def.id));
    if (!entry || !Number.isFinite(Number(entry.value?.normalized))) throw new Error(`PARAMETER_READBACK_MISSING:${def.path}`);
    return [def.path, Number(entry.value.normalized)];
  }).sort(([a], [b]) => a.localeCompare(b)));
  for (const [name, value] of Object.entries(ZERO_PARAMETERS)) {
    const expected = normalize(paramDef(harness.descriptor, name), value);
    if (parameters[name] !== expected) throw new Error(`ZERO_CONTROL_READBACK_MISMATCH:${name}:${parameters[name]}!=${expected}`);
  }
  const oversample = paramDef(harness.descriptor, 'oversample');
  if (!oversample) throw new Error('OVERSAMPLE_PARAMETER_MISSING');
  const normalized = parameters.oversample;
  const enumValues = oversample.enum_values || [];
  const enumIndex = enumValues.length > 1 ? Math.round(normalized * (enumValues.length - 1)) : 0;
  return {
    parameters,
    oversample: {normalized, effectiveValue: enumValues[enumIndex] ?? null},
    seed: `0x${SEED.toString(16)}`,
  };
}

function withBuildHarness(buildDir, callback) {
  const previous = process.env.SORAOTO_WASM_BUILD_DIR;
  process.env.SORAOTO_WASM_BUILD_DIR = buildDir;
  let harness;
  try {
    harness = new PluginHarness(REPO_ROOT, BUILD_RELATIVE_WASM, {sampleRate: SAMPLE_RATE, maxFrames: BLOCK_FRAMES});
    return callback(harness);
  } finally {
    try { harness?.close(); } finally {
      if (previous == null) delete process.env.SORAOTO_WASM_BUILD_DIR;
      else process.env.SORAOTO_WASM_BUILD_DIR = previous;
    }
  }
}

function preflight(args, builds) {
  const head = git(['rev-parse', 'HEAD']);
  const inputDrift = changedProductInputs(head);
  if (inputDrift.length) throw new Error(`PRODUCT_INPUT_DRIFT_FROM_PIN:${inputDrift.join(',')}`);
  const productSource = fs.readFileSync(path.join(REPO_ROOT, 'wasm/plugins/dsp/super-synth/src/plugin.c'), 'utf8');
  if (!/g_noise\s*=\s*0x7f4a7c15u/.test(productSource)) throw new Error('PRODUCTION_RESET_SEED_SOURCE_NOT_VERIFIED');
  const checks = {};
  const previous = process.env.SORAOTO_WASM_BUILD_DIR;
  try {
    process.env.SORAOTO_WASM_BUILD_DIR = args.productionBuildDir;
    const production = new PluginHarness(REPO_ROOT, BUILD_RELATIVE_WASM, {sampleRate: SAMPLE_RATE, maxFrames: BLOCK_FRAMES});
    try {
      const readback = prepareHarness(production);
      checks.production = {
        initialized: true, abi: production.e.soraoto_plugin_abi_version() >>> 0,
        descriptorHash: sha256(Buffer.from(production.bytes)), parameterReadbackCount: Object.keys(readback.parameters).length,
        oversample: readback.oversample, seed: readback.seed,
        seedEvidence: 'production plugin.c reset assigns g_noise=0x7f4a7c15u; product inputs match the pinned source',
        guardTelemetry: typeof production.e.soraoto_supersynth_guard_hit_count === 'function' ? 'AVAILABLE' : 'NOT_AVAILABLE',
      };
    } finally { production.close(); }
    process.env.SORAOTO_WASM_BUILD_DIR = args.captureBuildDir;
    const diagnostic = new PluginHarness(REPO_ROOT, BUILD_RELATIVE_WASM, {sampleRate: SAMPLE_RATE, maxFrames: BLOCK_FRAMES});
    try {
      const readback = prepareHarness(diagnostic);
      capture.exportNames(diagnostic.e);
      if (diagnostic.e.soraoto_supersynth_acoustic_capture_reset_seed() !== SEED) throw new Error('CAPTURE_RESET_SEED_MISMATCH');
      if (diagnostic.e.soraoto_supersynth_acoustic_capture_internal_frames() !== 0
          || diagnostic.e.soraoto_supersynth_acoustic_capture_host_frames() !== 0) throw new Error('CAPTURE_PREFLIGHT_TRACE_NOT_EMPTY');
      if (typeof diagnostic.e.soraoto_supersynth_guard_hit_count !== 'function') throw new Error('CAPTURE_GUARD_TELEMETRY_MISSING');
      checks.capture = {
        initialized: true, abi: diagnostic.e.soraoto_plugin_abi_version() >>> 0,
        parameterReadbackCount: Object.keys(readback.parameters).length,
        oversample: readback.oversample,
        seed: `0x${diagnostic.e.soraoto_supersynth_acoustic_capture_reset_seed().toString(16)}`,
        seedEvidence: 'capture reset-seed export readback',
        captureExports: 'ALL_REQUIRED', guardTelemetry: 'AVAILABLE', blockFrames: BLOCK_FRAMES,
      };
    } finally { diagnostic.close(); }
  } finally {
    if (previous == null) delete process.env.SORAOTO_WASM_BUILD_DIR;
    else process.env.SORAOTO_WASM_BUILD_DIR = previous;
  }
  if (JSON.stringify(checks.production.oversample) !== JSON.stringify(checks.capture.oversample)
      || checks.production.seed !== checks.capture.seed) throw new Error('BUILD_PREPARATION_PARITY_MISMATCH');
  return {head, productPin: PRODUCT_PIN, productInputDrift: inputDrift, checks, builds};
}

function eventsForBlock(caseSpec, start, end) {
  return caseSpec.events.filter(event => event.hostFrame >= start && event.hostFrame < end)
    .map(event => ({kind: event.kind, noteId: event.noteId, pitch: event.pitch, velocity: event.velocity,
      offset: event.hostFrame - start}));
}

function validateContactRows(rows, startSample, internalFrames) {
  for (const row of rows) {
    if (!Number.isInteger(row.sampleIndex) || row.sampleIndex < startSample || row.sampleIndex >= startSample + internalFrames)
      throw new Error('CONTACT_SAMPLE_INDEX_OUTSIDE_BLOCK');
    if (row.noteId !== NOTE_ID) throw new Error(`UNEXPECTED_CONTACT_NOTE_ID:${row.noteId}`);
    const values = [row.force, row.compressionBefore, row.compressionAfter, row.hammerVelocityBefore,
      row.hammerVelocityAfter, row.incidentVelocity, row.impedanceSum, row.frozenHardness,
      row.bridgeVelocity, row.bridgeForce, row.boardReturnVelocity, ...row.lanes.flat()];
    if (values.some(value => !Number.isFinite(value))) throw new Error('CONTACT_ROW_NONFINITE');
    if (row.guardHits !== 0) throw new Error('CAPTURE_CONTACT_GUARD_HIT');
    if ((row.validMask & capture.CONTACT_VALID.solvePresent) !== 0
        && (row.validMask & capture.CONTACT_VALID.resultValid) === 0) throw new Error('CONTACT_SOLVE_INVALID');
  }
}

function validateCaptureBlock(block, expectedFrames, previousContactSample = -1) {
  if (!block || !block.meta || !(block.taps instanceof Map)) throw new Error('CAPTURE_BLOCK_SHAPE_INVALID');
  if (block.meta.hostFrames !== expectedFrames || block.meta.internalFrames !== expectedFrames * 2
      || block.meta.oversampleFactor !== 2) throw new Error('CAPTURE_BLOCK_RATE_MISMATCH');
  if (block.meta.nonfiniteCount !== 0) throw new Error(`CAPTURE_TRACE_NONFINITE:${block.meta.nonfiniteCount}`);
  if (block.meta.overflowCount !== 0 || block.meta.duplicateVoiceFrames !== 0) throw new Error('CAPTURE_TRACE_OVERFLOW_OR_DUPLICATE');
  for (const tap of capture.TAP_SPECS) {
    const channels = block.taps.get(tap.id);
    const expectedCount = tap.host ? expectedFrames : expectedFrames * 2;
    if (!Array.isArray(channels) || channels.length !== tap.channels
        || channels.some(channel => !(channel instanceof Float32Array) || channel.length !== expectedCount))
      throw new Error(`CAPTURE_REQUIRED_TAP_MISSING_OR_SHAPE:${tap.name}`);
    if (capture.countNonFinite(channels) !== 0) throw new Error(`CAPTURE_TAP_NONFINITE:${tap.name}`);
  }
  validateContactRows(block.contacts, block.meta.startSample, block.meta.internalFrames);
  for (let index = 1; index < block.contacts.length; index++) {
    if (block.contacts[index].sampleIndex < block.contacts[index - 1].sampleIndex) throw new Error('CONTACT_TRACE_SAMPLE_ORDER');
  }
  if (block.contacts.length && block.contacts[0].sampleIndex < previousContactSample) throw new Error('CONTACT_TRACE_DISCONTINUITY');
  return block.contacts.at(-1)?.sampleIndex ?? previousContactSample;
}

function wavPayload(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('PARITY_WAV_HEADER_INVALID');
  let offset = 12, format = null, payload = null;
  while (offset + 8 <= bytes.length) {
    const tag = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4), body = offset + 8;
    if (body + size > bytes.length) throw new Error(`PARITY_WAV_CHUNK_TRUNCATED:${tag}`);
    if (tag === 'fmt ') format = {encoding: bytes.readUInt16LE(body), channels: bytes.readUInt16LE(body + 2), sampleRate: bytes.readUInt32LE(body + 4), bits: bytes.readUInt16LE(body + 14)};
    if (tag === 'data') payload = bytes.subarray(body, body + size);
    offset = body + size + (size & 1);
  }
  if (!format || format.encoding !== 3 || format.bits !== 32 || format.channels !== 2 || format.sampleRate !== SAMPLE_RATE || !payload)
    throw new Error('PARITY_WAV_FORMAT_INVALID');
  return {format, payload};
}

function float32BitwiseEqual(left, right) {
  if (!Buffer.isBuffer(left) || !Buffer.isBuffer(right)) throw new TypeError('float32BitwiseEqual expects raw WAV data buffers');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function syncJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, {mode: 0o600});
}

function fileMetadata(file, extras = {}) {
  const stat = fs.statSync(file);
  return sha256File(file).then(hash => ({bytes: stat.size, sha256: hash, ...extras}));
}

async function renderProduction(caseSpec, caseRoot, build) {
  const productionRoot = path.join(caseRoot, 'production');
  fs.mkdirSync(productionRoot, {recursive: false, mode: 0o700});
  const wavPath = path.join(productionRoot, 'final.wav');
  const writer = new capture.FloatWavWriter(wavPath, SAMPLE_RATE, 2);
  const previous = process.env.SORAOTO_WASM_BUILD_DIR;
  process.env.SORAOTO_WASM_BUILD_DIR = build.buildDir;
  let harness, processed = 0, nonfinite = 0, peak = 0, noteOffSent = false, guardStart = null;
  let readback = null;
  try {
    harness = new PluginHarness(REPO_ROOT, BUILD_RELATIVE_WASM, {sampleRate: SAMPLE_RATE, maxFrames: BLOCK_FRAMES});
    readback = prepareHarness(harness);
    const guardAvailable = typeof harness.e.soraoto_supersynth_guard_hit_count === 'function';
    if (guardAvailable) guardStart = harness.e.soraoto_supersynth_guard_hit_count();
    while (processed < TOTAL_FRAMES) {
      const frames = Math.min(BLOCK_FRAMES, TOTAL_FRAMES - processed), end = processed + frames;
      const events = eventsForBlock(caseSpec, processed, end);
      if (events.some(event => event.kind === 2)) noteOffSent = true;
      const audio = harness.process(frames, {events})[0];
      writer.write(audio);
      for (const channel of audio) for (const sample of channel) {
        if (!Number.isFinite(sample)) nonfinite++;
        else peak = Math.max(peak, Math.abs(sample));
      }
      processed = end;
    }
    if (processed !== TOTAL_FRAMES || (caseSpec.noteOffHostFrame != null && !noteOffSent)) throw new Error('PRODUCTION_RENDER_TIMELINE_INCOMPLETE');
    writer.close();
    const guard = guardAvailable
      ? {status: 'AVAILABLE', hits: (harness.e.soraoto_supersynth_guard_hit_count() - guardStart) >>> 0}
      : {status: 'NOT_AVAILABLE', hits: null};
    if (guard.status === 'AVAILABLE' && guard.hits !== 0) throw new Error('PRODUCTION_OUTPUT_GUARD_HIT');
    if (nonfinite !== 0) throw new Error(`PRODUCTION_NONFINITE_OUTPUT:${nonfinite}`);
    return {
      role: 'production', wavPath, wav: await fileMetadata(wavPath, {frames: writer.frames, sampleRate: SAMPLE_RATE, channels: 2}),
      hostFrames: processed, nonfiniteSamples: nonfinite, peak, guard, readback,
      seed: readback.seed, noteOffSent, events: caseSpec.events,
    };
  } finally {
    writer.close();
    try { harness?.close(); } finally {
      if (previous == null) delete process.env.SORAOTO_WASM_BUILD_DIR;
      else process.env.SORAOTO_WASM_BUILD_DIR = previous;
    }
  }
}

async function renderCapture(caseSpec, caseRoot, build, sourceHead, persistProgress) {
  const captureRoot = path.join(caseRoot, 'capture');
  fs.mkdirSync(captureRoot, {recursive: false, mode: 0o700});
  const writers = new Map(capture.TAP_SPECS.map(tap => [tap.id,
    new capture.FloatWavWriter(path.join(captureRoot, tap.file), tap.sampleRate, tap.channels)]));
  const contact = new capture.ContactCsvWriter(path.join(captureRoot, 'contact.csv'));
  const previous = process.env.SORAOTO_WASM_BUILD_DIR;
  process.env.SORAOTO_WASM_BUILD_DIR = build.buildDir;
  let harness, readback = null, processed = 0, blocks = 0, nonfinite = 0, contactRows = 0;
  let guardStart = null, guardEnd = null, lastContactSample = -1;
  const continuity = new capture.BlockContinuity({sourceHead, captureWasmSha256: build.wasmSha256});
  let captureError = null;
  try {
    harness = new PluginHarness(REPO_ROOT, BUILD_RELATIVE_WASM, {sampleRate: SAMPLE_RATE, maxFrames: BLOCK_FRAMES});
    capture.exportNames(harness.e);
    if (harness.e.soraoto_supersynth_acoustic_capture_reset_seed() !== SEED) throw new Error('CAPTURE_RESET_SEED_MISMATCH');
    if (typeof harness.e.soraoto_supersynth_guard_hit_count !== 'function') throw new Error('CAPTURE_GUARD_TELEMETRY_MISSING');
    readback = prepareHarness(harness);
    if (harness.e.soraoto_supersynth_acoustic_capture_internal_frames() !== 0
        || harness.e.soraoto_supersynth_acoustic_capture_host_frames() !== 0) throw new Error('CAPTURE_TRACE_NOT_EMPTY_BEFORE_RUN');
    guardStart = harness.e.soraoto_supersynth_guard_hit_count() >>> 0;
    while (processed < TOTAL_FRAMES) {
      const frames = Math.min(BLOCK_FRAMES, TOTAL_FRAMES - processed), end = processed + frames;
      const events = eventsForBlock(caseSpec, processed, end);
      capture.processCaptureBlock(harness, frames, {events});
      const block = capture.drainBlock(harness, frames, continuity,
        {sourceHead, captureWasmSha256: build.wasmSha256});
      lastContactSample = validateCaptureBlock(block, frames * 1, lastContactSample);
      for (const tap of capture.TAP_SPECS) writers.get(tap.id).write(block.taps.get(tap.id));
      contact.write(block.contacts);
      contactRows += block.contacts.length;
      nonfinite += block.meta.nonfiniteCount;
      processed = end;
      blocks++;
      guardEnd = harness.e.soraoto_supersynth_guard_hit_count() >>> 0;
      if (guardEnd !== guardStart) throw new Error(`CAPTURE_OUTPUT_GUARD_HIT:${guardEnd - guardStart}`);
      if (blocks % 16 === 0) persistProgress({processedFrames: processed, blocks, internalFrames: continuity.nextSample, contactRows});
    }
    if (processed !== TOTAL_FRAMES || continuity.nextSample !== TOTAL_FRAMES * 2) throw new Error('CAPTURE_RENDER_TIMELINE_INCOMPLETE');
    if (contactRows === 0) throw new Error('CAPTURE_CONTACT_TRACE_MISSING');
    if (caseSpec.noteOffHostFrame != null && !caseSpec.events.some(event => event.kind === 2 && event.hostFrame === NOTE_OFF_FRAME))
      throw new Error('CAPTURE_NOTE_OFF_EVENT_MISSING');
    guardEnd = harness.e.soraoto_supersynth_guard_hit_count() >>> 0;
    if (guardEnd !== guardStart) throw new Error('CAPTURE_OUTPUT_GUARD_HIT');
  } catch (error) {
    captureError = error;
    throw error;
  } finally {
    for (const writer of writers.values()) writer.close();
    contact.close();
    try { harness?.close(); } finally {
      if (previous == null) delete process.env.SORAOTO_WASM_BUILD_DIR;
      else process.env.SORAOTO_WASM_BUILD_DIR = previous;
    }
    if (captureError) {
      const partialFiles = {};
      for (const tap of capture.TAP_SPECS) {
        const file = path.join(captureRoot, tap.file);
        if (fs.existsSync(file)) partialFiles[tap.file] = {bytes: fs.statSync(file).size, sha256: await sha256File(file)};
      }
      syncJson(path.join(captureRoot, 'partial.json'), {
        schemaVersion: 1, case: caseSpec, sourceHead, captureWasmSha256: build.wasmSha256,
        hostFramesCompleted: processed, internalFramesCompleted: continuity.nextSample,
        blockCount: blocks, contactRows, guardStart, guardEnd, error: captureError.message, partialFiles,
      });
    }
  }
  const files = {};
  for (const tap of capture.TAP_SPECS) {
    const file = path.join(captureRoot, tap.file), writer = writers.get(tap.id);
    files[tap.name] = await fileMetadata(file, {frames: writer.frames, sampleRate: tap.sampleRate,
      channels: tap.channels, channelOrder: tap.channelOrder, units: tap.units});
    if (writer.frames !== (tap.host ? TOTAL_FRAMES : TOTAL_FRAMES * 2)) throw new Error(`CAPTURE_FINAL_TAP_FRAME_COUNT:${tap.name}`);
  }
  const contactMetadata = await fileMetadata(path.join(captureRoot, 'contact.csv'), {
    rows: contact.rows, invalidRows: contact.invalidRows, separationObserved: contact.separationSeen,
    completeThroughSeparation: contact.separationSeen,
  });
  return {
    role: 'capture', captureRoot, files, contact: contactMetadata, hostFrames: processed,
    internalFrames: continuity.nextSample, oversampleFactor: 2, blocks, nonfiniteTraceValues: nonfinite,
    outputGuardHits: guardEnd - guardStart, outputGuardStatus: 'AVAILABLE', contactRows,
    contactTrace: {firstSample: 0, lastSample: lastContactSample, separationObserved: contact.separationSeen},
    resetSeed: `0x${SEED.toString(16)}`, readback, noteOffSent: caseSpec.noteOffHostFrame != null,
    events: caseSpec.events,
  };
}

async function comparePair(caseSpec, production, diagnostic) {
  if (production.hostFrames !== TOTAL_FRAMES || diagnostic.hostFrames !== TOTAL_FRAMES
      || diagnostic.internalFrames !== TOTAL_FRAMES * 2 || diagnostic.oversampleFactor !== 2)
    throw new Error('PAIR_FRAME_COUNT_MISMATCH');
  if (production.wav.frames !== TOTAL_FRAMES || diagnostic.files.final.frames !== TOTAL_FRAMES
      || production.wav.channels !== 2 || diagnostic.files.final.channels !== 2
      || production.wav.sampleRate !== SAMPLE_RATE || diagnostic.files.final.sampleRate !== SAMPLE_RATE)
    throw new Error('PAIR_FINAL_WAV_SHAPE_MISMATCH');
  if (production.seed !== diagnostic.resetSeed) throw new Error('PAIR_SEED_MISMATCH');
  if (JSON.stringify(production.readback.parameters) !== JSON.stringify(diagnostic.readback.parameters)
      || JSON.stringify(production.readback.oversample) !== JSON.stringify(diagnostic.readback.oversample))
    throw new Error('PAIR_PARAMETER_READBACK_MISMATCH');
  if (JSON.stringify(production.events) !== JSON.stringify(diagnostic.events)
      || JSON.stringify(production.events) !== JSON.stringify(caseSpec.events)) throw new Error('PAIR_EVENT_MISMATCH');
  const productionWav = wavPayload(production.wavPath);
  const captureWav = wavPayload(path.join(diagnostic.captureRoot, 'final.wav'));
  if (!float32BitwiseEqual(productionWav.payload, captureWav.payload)) throw new Error('PAIR_PCM_BITWISE_PARITY_MISMATCH');
  return {status: 'PASS', comparison: 'raw-float32-stereo-payload-bitwise',
    frames: TOTAL_FRAMES, payloadBytes: productionWav.payload.length,
    productionSha256: production.wav.sha256, captureSha256: diagnostic.files.final.sha256};
}

async function runFixedMatrix({cases, manifest, maxExecutions, persist, renderProductionCase, renderCaptureCase, compareCase, finalize = null}) {
  validateCaseMatrix(cases);
  if (maxExecutions !== 60) throw new Error('EXECUTION_CAP_MUST_BE_60');
  for (const caseSpec of cases) {
    const entry = {
      id: caseSpec.id, input: caseSpec, status: 'STARTED', executions: {},
    };
    manifest.cases.push(entry);
    for (const role of ['production', 'capture']) {
      if (manifest.execution.started >= maxExecutions) throw new Error('RENDER_EXECUTION_CAP_REACHED');
      manifest.execution.started++;
      entry.executions[role] = {status: 'STARTED', startedAt: isoNow()};
      manifest.execution.current = {caseId: caseSpec.id, role, startedAt: entry.executions[role].startedAt};
      persist();
      try {
        const result = role === 'production'
          ? await renderProductionCase(caseSpec, entry)
          : await renderCaptureCase(caseSpec, entry);
        entry.executions[role] = {status: 'COMPLETE', startedAt: entry.executions[role].startedAt,
          completedAt: isoNow(), result};
        manifest.execution.completed++;
        manifest.execution.current = null;
        persist();
      } catch (error) {
        entry.executions[role] = {status: 'FAILED', startedAt: entry.executions[role].startedAt,
          failedAt: isoNow(), error: error.message};
        entry.status = 'FAILED';
        manifest.execution.current = null;
        manifest.status = 'BLOCKED';
        manifest.failure = {caseId: caseSpec.id, role, error: error.message, stoppedAt: isoNow()};
        persist();
        throw error;
      }
    }
    const production = entry.executions.production.result;
    const diagnostic = entry.executions.capture.result;
    try {
      entry.parity = await compareCase(caseSpec, production, diagnostic);
      entry.status = 'COMPLETE';
      manifest.execution.pairedComplete++;
      persist();
    } catch (error) {
      entry.status = 'FAILED';
      entry.parity = {status: 'FAIL', error: error.message};
      manifest.status = 'BLOCKED';
      manifest.failure = {caseId: caseSpec.id, role: 'pair-check', error: error.message, stoppedAt: isoNow()};
      persist();
      throw error;
    }
  }
  if (finalize) await finalize();
  manifest.status = 'COMPLETE';
  manifest.completedAt = isoNow();
  manifest.execution.current = null;
  persist();
  return manifest;
}

async function artifactInventory(root) {
  const paths = [];
  function visit(directory, relative = '') {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const absolute = path.join(directory, entry.name), child = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`ARTIFACT_SYMLINK_REJECTED:${child}`);
      if (entry.isDirectory()) visit(absolute, child);
      else if (entry.isFile()) paths.push({absolute, relative: child, bytes: fs.statSync(absolute).size});
      else throw new Error(`ARTIFACT_ENTRY_TYPE_UNSUPPORTED:${child}`);
    }
  }
  visit(root);
  const files = [];
  for (const item of paths) files.push({path: item.relative, bytes: item.bytes, sha256: await sha256File(item.absolute)});
  return {files, fileCount: files.length, totalBytes: files.reduce((sum, item) => sum + item.bytes, 0)};
}

function writeManifest(file, manifest) {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, {mode: 0o600});
  fs.renameSync(temporary, file);
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const output = assertFreshOutput(args.output);
  let manifest = {
    schemaVersion: 1,
    contract: 'ISSUE7_ACOUSTIC_ATTRIBUTION_V1_APPROVED',
    status: 'PREFLIGHT',
    generatedAt: isoNow(),
    source: null,
    runner: {path: path.relative(REPO_ROOT, __filename), sha256: sha256(fs.readFileSync(__filename)), head: null},
    execution: {max: 60, started: 0, completed: 0, pairedComplete: 0, current: null},
    matrix: {caseSet: 'review30', caseCount: 30, order: 'pitch-major,velocity-minor,C4-last;production-before-capture'},
    settings: {hostSampleRate: SAMPLE_RATE, internalRateExpected: 96000, maxBlockFrames: BLOCK_FRAMES,
      totalHostFrames: TOTAL_FRAMES, noteOffHostFrame: NOTE_OFF_FRAME, noteId: NOTE_ID,
      resetSeed: `0x${SEED.toString(16)}`, exactPcmParity: 'raw-float32-stereo-payload-bitwise'},
    artifactRoot: output.artifactRoot,
    cases: [],
    failure: null,
  };
  const persist = () => writeManifest(output.output, manifest);
  persist();
  const cases = buildCaseMatrix();
  try {
    validateCaseMatrix(cases);
    if (args.productionBuildDir === args.captureBuildDir) throw new Error('BUILD_DIRECTORIES_MUST_DIFFER');
    const builds = configuredBuilds(args);
    const source = preflight(args, builds);
    manifest.runner.head = source.head;
    manifest.source = source;
    manifest.status = 'RUNNING';
    const storage = fs.statfsSync('/private/tmp');
    const freeBytesAtStart = storage.bavail * storage.bsize;
    const minimumFreeBytes = 1024 * 1024 * 1024;
    if (freeBytesAtStart < minimumFreeBytes) throw new Error(`INSUFFICIENT_OUTPUT_STORAGE:${freeBytesAtStart}`);
    manifest.preflight = {status: 'PASS', completedAt: isoNow(), outputPathValidated: true,
      driveSyncRejected: true, freeBytesAtStart, minimumFreeBytes,
      buildCommands: [
        'rtk cmake -S wasm -B build/issue7-brightness-attribution-v1/production -DCMAKE_TOOLCHAIN_FILE="$PWD/wasm/cmake/wasm32-clang.cmake" -DBUILD_TESTING=OFF -DSORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=OFF -DSORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE=OFF -DSORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS=OFF -DSORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS=OFF',
        'rtk cmake --build build/issue7-brightness-attribution-v1/production --target soraoto_dsp_super_synth',
        'rtk cmake -S wasm -B build/issue7-brightness-attribution-v1/capture -DCMAKE_TOOLCHAIN_FILE="$PWD/wasm/cmake/wasm32-clang.cmake" -DBUILD_TESTING=ON -DSORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON -DSORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE=ON -DSORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS=OFF -DSORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS=OFF -DSORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS=OFF -DSORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS=OFF',
        'rtk cmake --build build/issue7-brightness-attribution-v1/capture --target soraoto_dsp_super_synth',
      ]};
    persist();
    await runFixedMatrix({
      cases, manifest, maxExecutions: args.maxExecutions, persist,
      finalize: async () => {
        const inventory = await artifactInventory(output.artifactRoot);
        manifest.artifacts = {root: path.basename(output.artifactRoot), caseCount: manifest.execution.pairedComplete,
          completedRenderExecutions: manifest.execution.completed, ...inventory};
      },
      renderProductionCase: async (caseSpec, entry) => {
        const caseRoot = path.join(output.artifactRoot, 'cases', caseSpec.id);
        fs.mkdirSync(caseRoot, {recursive: true, mode: 0o700});
        return renderProduction(caseSpec, caseRoot, builds.production);
      },
      renderCaptureCase: async (caseSpec, entry) => {
        const caseRoot = path.join(output.artifactRoot, 'cases', caseSpec.id);
        return renderCapture(caseSpec, caseRoot, builds.capture, source.head,
          progress => { entry.progress = progress; persist(); });
      },
      compareCase: comparePair,
    });
    persist();
    return manifest;
  } catch (error) {
    if (manifest.status !== 'BLOCKED') manifest.status = 'BLOCKED';
    manifest.failure = manifest.failure || {error: error.message, stoppedAt: isoNow()};
    manifest.partial = true;
    try { persist(); } catch {}
    throw error;
  }
}

if (require.main === module) {
  main().then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`))
    .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}

module.exports = {
  PRODUCT_PIN, SEED, SAMPLE_RATE, BLOCK_FRAMES, NOTE_SECONDS, TOTAL_FRAMES, NOTE_OFF_FRAME, NOTE_ID,
  TAP_SPECS: capture.TAP_SPECS, ZERO_PARAMETERS, buildCaseMatrix, validateCaseMatrix, parseArgs,
  validatePrivateTmpPath, assertFreshOutput, cacheValues, configuredBuilds, prepareHarness, validateContactRows, validateCaptureBlock,
  wavPayload, float32BitwiseEqual, runFixedMatrix, artifactInventory, main,
};
