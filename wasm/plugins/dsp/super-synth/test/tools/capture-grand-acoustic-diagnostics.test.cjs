'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {PluginHarness} = require('../../../../../test/helpers/plugin-harness.cjs');
const capture = require('./capture-grand-acoustic-diagnostics.cjs');

const ROOT = path.resolve(__dirname, '../../../../../../');
const CAPTURE_BUILD = process.env.ISSUE7_CAPTURE_BUILD;
const DIAGNOSTIC_BUILD = process.env.ISSUE7_DIAGNOSTIC_BUILD;
const RELEASE_BUILD = process.env.ISSUE7_RELEASE_BUILD;
const HAVE_BUILDS = Boolean(CAPTURE_BUILD && DIAGNOSTIC_BUILD && RELEASE_BUILD);
const WASM_REL = 'plugins/dsp/super-synth/plugin.wasm';

test('the corrected-head dataset requires the exact +9 cap amendment and preserves the reserve', () => {
  assert.equal(capture.requireAuthorizedBudgetCap(5273).amendedCumulativeCap, 5273);
  assert.throws(() => capture.requireAuthorizedBudgetCap(5264), /exact cap 5273/);
  assert.equal(capture.budgetAfterCell(1).cumulativeChargedAfterThisCell, 3303);
  const finalCell = capture.budgetAfterCell(9);
  assert.equal(finalCell.cumulativeChargedBefore, 3302);
  assert.equal(finalCell.cumulativeChargedAfterThisCell, 3311);
  assert.equal(finalCell.reservedCalls, 1962);
  assert.equal(finalCell.acceptanceCalls, 0);
  assert.throws(() => capture.budgetAfterCell(10), /ORDINAL_INVALID/);
});

test('contact CSV hashes are recorded in the standalone manifest and checksum file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'issue7-capture-manifest-'));
  try {
    fs.writeFileSync(path.join(root, 'README.md'), 'diagnostic dataset\n');
    const archiveDirectory = path.join(root, 'archives'); fs.mkdirSync(archiveDirectory);
    const archivePath = path.join(archiveDirectory, 'C2-m036_v032.zip');
    fs.writeFileSync(archivePath, Buffer.from('zip fixture'));
    const cellDirectory = path.join(root, 'm036_v032'); fs.mkdirSync(cellDirectory);
    fs.writeFileSync(path.join(cellDirectory, 'contact.csv'), 'sample,force\n0,0.5\n');
    const contactCsv = await capture.contactCsvMetadata(cellDirectory);
    const row = {cell: 'm036_v032', bytes: 12, manifest: {cell: {id: 'm036_v032'},
      builds: {captureWasmSha256: 'a'.repeat(64)}, effectiveParameterSnapshot: {preset: 'concert_grand'}, contactCsv}};
    const archive = {path: archivePath, bytes: fs.statSync(archivePath).size,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex')};
    await capture.writeDeliveryManifest({outputRoot: root, sourceHead: 'b'.repeat(40), rows: [row],
      captureReport: {budget: capture.BUDGET_AMENDMENT}, archives: [archive], referenceSet: {
        archiveName: 'reference.zip', archiveSha256: 'c'.repeat(64), sfzMember: 'reference.sfz',
        sfzSha256: 'd'.repeat(64), references: {m036_v032: {sampleSha256: 'e'.repeat(64)}}}});
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.cells[0].contactCsv, contactCsv);
    const sums = fs.readFileSync(path.join(root, 'SHA256SUMS.txt'), 'utf8');
    assert.match(sums, /C2-m036_v032\.zip/);
    assert.match(sums, /manifest\.json/);
    assert.match(sums, /README\.md/);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

function withBuild(buildDir, fn) {
  const previous = process.env.SORAOTO_WASM_BUILD_DIR;
  process.env.SORAOTO_WASM_BUILD_DIR = buildDir;
  try { return fn(); }
  finally {
    if (previous == null) delete process.env.SORAOTO_WASM_BUILD_DIR;
    else process.env.SORAOTO_WASM_BUILD_DIR = previous;
  }
}
function readFileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function renderShortFixture(buildDir, expectCapture) {
  return withBuild(buildDir, () => {
    const h = new PluginHarness(ROOT, WASM_REL, {sampleRate: 48000, maxFrames: 128});
    try {
      if (expectCapture) {
        for (const name of [
          'soraoto_supersynth_acoustic_capture_tap_count',
          'soraoto_supersynth_acoustic_capture_contact_value',
        ]) assert.equal(typeof h.e[name], 'function', `${name} export`);
      } else assert.equal(typeof h.e.soraoto_supersynth_acoustic_capture_tap_count, 'undefined');
      h.applyPreset('concert_grand');
      h.e.soraoto_plugin_reset();
      const blocks = [];
      const first = expectCapture
        ? capture.processCaptureBlock(h, 128, {events: [{kind: 1, noteId: 107, pitch: 36, velocity: 80 / 127, offset: 0}]})
        : h.process(128, {events: [{kind: 1, noteId: 107, pitch: 36, velocity: 80 / 127, offset: 0}]});
      blocks.push(first[0][0], first[0][1]);
      const short = expectCapture ? capture.processCaptureBlock(h, 13) : h.process(13);
      blocks.push(short[0][0], short[0][1]);
      for (let i = 0; i < 23; i++) {
        const output = expectCapture ? capture.processCaptureBlock(h, 128) : h.process(128);
        blocks.push(output[0][0], output[0][1]);
      }
      const length = blocks.reduce((sum, block) => sum + block.length, 0);
      const interleaved = new Float32Array(length);
      let offset = 0;
      for (let block = 0; block < blocks.length; block += 2) {
        const left = blocks[block], right = blocks[block + 1];
        for (let i = 0; i < left.length; i++) { interleaved[offset++] = left[i]; interleaved[offset++] = right[i]; }
      }
      return interleaved;
    } finally { h.close(); }
  });
}

test('32-bit float WAV round-trips unclipped values, channel order, and non-finite samples', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'issue7-capture-wav-'));
  try {
    const file = path.join(root, 'three-channel.wav'), writer = new capture.FloatWavWriter(file, 96000, 3);
    writer.write([
      Float32Array.of(-2.25, 0.125),
      Float32Array.of(1.5, Number.NaN),
      Float32Array.of(3.75, -0.5),
    ]);
    writer.close();
    const decoded = capture.readFloatWav(fs.readFileSync(file));
    assert.equal(decoded.sampleRate, 96000);
    assert.equal(decoded.frames, 2);
    assert.deepEqual([...decoded.channels[0]], [-2.25, 0.125]);
    assert.equal(decoded.channels[1][0], 1.5);
    assert.ok(Number.isNaN(decoded.channels[1][1]));
    assert.deepEqual([...decoded.channels[2]], [3.75, -0.5]);
    assert.equal(capture.countNonFinite(decoded.channels), 1);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('cell and provenance block checks reject wrong sample indices and hashes', () => {
  assert.equal(capture.cellFor(36, 32).id, 'm036_v032');
  assert.throws(() => capture.cellFor(36, 31), /CAPTURE_CELL_NOT_AUTHORIZED/);
  const continuity = new capture.BlockContinuity({sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64)});
  continuity.accept({sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64), startSample: 0,
    hostFrames: 128, internalFrames: 256, oversampleFactor: 2, overflowCount: 0, duplicateVoiceFrames: 0});
  assert.throws(() => continuity.accept({sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64), startSample: 257,
    hostFrames: 13, internalFrames: 26, oversampleFactor: 2, overflowCount: 0, duplicateVoiceFrames: 0}), /CAPTURE_BLOCK_SAMPLE_DISCONTINUITY/);
  assert.throws(() => continuity.accept({sourceHead: 'a'.repeat(40), captureWasmSha256: 'c'.repeat(64), startSample: 256,
    hostFrames: 128, internalFrames: 256, oversampleFactor: 2, overflowCount: 0, duplicateVoiceFrames: 0}), /CAPTURE_BLOCK_PROVENANCE_MISMATCH/);
});

test('capture build path resolves through the plugin harness build root', () => {
  const config = capture.captureHarnessConfig('/tmp/issue7/builds/capture/plugins/dsp/super-synth/plugin.wasm');
  assert.equal(config.captureBuildDir, '/tmp/issue7/builds/capture');
  assert.equal(config.wasmRelative, 'plugins/dsp/super-synth/plugin.wasm');
});

test('capture, diagnostic, and release WASM builds are supplied for runtime verification', {skip: !HAVE_BUILDS}, () => {
  for (const build of [CAPTURE_BUILD, DIAGNOSTIC_BUILD, RELEASE_BUILD])
    assert.ok(fs.existsSync(path.join(build, WASM_REL)), `missing ${path.join(build, WASM_REL)}`);
});

test('trace has exact x2 block counts, continuity, empty zero-frame calls, and contact separation evidence',
  {skip: !HAVE_BUILDS}, () => {
    const outputs = withBuild(CAPTURE_BUILD, () => {
      const h = new PluginHarness(ROOT, WASM_REL, {sampleRate: 48000, maxFrames: 128});
      const allContactRows = [];
      const continuity = new capture.BlockContinuity({sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64)});
      try {
        h.applyPreset('concert_grand');
        h.e.soraoto_plugin_reset();
        capture.processCaptureBlock(h, 0);
        for (const tap of capture.TAP_SPECS) assert.equal(h.e.soraoto_supersynth_acoustic_capture_tap_count(tap.id), 0);
        assert.equal(h.e.soraoto_supersynth_acoustic_capture_contact_count(), 0);
        assert.equal(h.e.soraoto_supersynth_acoustic_capture_internal_frames(), 0);

        const firstOut = capture.processCaptureBlock(h, 128, {events: [{kind: 1, noteId: 107, pitch: 36, velocity: 80 / 127, offset: 0}]});
        const first = capture.drainBlock(h, 128, continuity, {sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64)});
        assert.equal(first.meta.internalFrames, 256);
        assert.equal(first.meta.startSample, 0);
        assert.deepEqual([...first.taps.get(0)[0]], [...firstOut[0][0]]);
        assert.deepEqual([...first.taps.get(0)[1]], [...firstOut[0][1]]);
        allContactRows.push(...first.contacts);

        const shortOut = capture.processCaptureBlock(h, 13);
        const short = capture.drainBlock(h, 13, continuity, {sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64)});
        assert.equal(short.meta.internalFrames, 26);
        assert.equal(short.meta.startSample, 256);
        assert.equal(short.meta.overflowCount, 0);
        assert.equal(short.meta.duplicateVoiceFrames, 0);
        assert.deepEqual([...short.taps.get(0)[0]], [...shortOut[0][0]]);
        allContactRows.push(...short.contacts);

        for (let i = 0; i < 23; i++) {
          capture.processCaptureBlock(h, 128);
          const block = capture.drainBlock(h, 128, continuity, {sourceHead: 'a'.repeat(40), captureWasmSha256: 'b'.repeat(64)});
          allContactRows.push(...block.contacts);
          assert.equal(block.meta.nonfiniteCount, 0);
        }
        assert.ok(allContactRows.some(row => row.activeBefore === 1));
        const terminalIndex = allContactRows.findIndex(row => row.activeBefore === 1 && row.activeAfter === 0
          && (row.validMask & capture.CONTACT_VALID.solvePresent) !== 0);
        assert.ok(terminalIndex >= 0, 'terminal contact separation must be present');
        assert.notEqual(allContactRows[terminalIndex].force, 0, 'the separation sample retains its final impulse');
        const after = allContactRows[terminalIndex + 1];
        assert.ok(after, 'the sample after separation must be captured');
        assert.equal(after.activeBefore, 0);
        assert.equal(after.force, 0);
        const sparse = allContactRows.find(row => row.stringCount < 3);
        assert.ok(sparse, 'fixture must include inactive string lanes');
        assert.equal(sparse.activeLanes, (1 << sparse.stringCount) - 1);
        for (let lane = sparse.stringCount; lane < 3; lane++) assert.ok(sparse.lanes[lane].every(value => value === 0));
        assert.equal(continuity.nextSample, (128 + 13 + 23 * 128) * 2);
        assert.equal(h.e.soraoto_supersynth_acoustic_capture_overflow_count(), 0);
        assert.equal(h.e.soraoto_supersynth_acoustic_capture_duplicate_voice_frames(), 0);
        assert.equal(h.e.soraoto_supersynth_acoustic_capture_reset_seed(), 0x7f4a7c15);
      } finally { h.close(); }
      return allContactRows.length;
    });
    assert.ok(outputs > 0);
  });

test('capture instrumentation leaves synthetic PCM bit-identical to guard diagnostics', {skip: !HAVE_BUILDS}, () => {
  const withCapture = renderShortFixture(CAPTURE_BUILD, true);
  const diagnostic = renderShortFixture(DIAGNOSTIC_BUILD, false);
  assert.equal(Buffer.compare(Buffer.from(withCapture.buffer), Buffer.from(diagnostic.buffer)), 0);
});

test('release WASM has no capture-only exports', {skip: !HAVE_BUILDS}, () => {
  withBuild(RELEASE_BUILD, () => {
    const h = new PluginHarness(ROOT, WASM_REL, {sampleRate: 48000, maxFrames: 128});
    try {
      assert.equal(typeof h.e.soraoto_supersynth_acoustic_capture_tap_count, 'undefined');
      assert.equal(typeof h.e.soraoto_supersynth_acoustic_capture_contact_value, 'undefined');
      assert.equal(h.e.soraoto_plugin_abi_version() >>> 0, 0x00010000);
    } finally { h.close(); }
  });
});

