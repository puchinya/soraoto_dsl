'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const capture = require('./capture-grand-acoustic-diagnostics.cjs');
const runner = require('./capture-issue7-brightness-attribution-v1.cjs');
const analyzer = require('./analyze-issue7-brightness-attribution-v1.cjs');

function manifest() {
  return {status: 'RUNNING', execution: {max: 60, started: 0, completed: 0, pairedComplete: 0, current: null}, cases: []};
}

function mockBlock(frames = 2) {
  const taps = new Map(capture.TAP_SPECS.map(tap => [tap.id,
    Array.from({length: tap.channels}, () => new Float32Array(tap.host ? frames : frames * 2))]));
  return {meta: {hostFrames: frames, internalFrames: frames * 2, oversampleFactor: 2,
    nonfiniteCount: 0, overflowCount: 0, duplicateVoiceFrames: 0, startSample: 0}, taps, contacts: []};
}

function tone({sampleRate = 48000, duration = 0.5, frequencies, amplitudes = () => [1, 0.1]}) {
  const length = Math.floor(sampleRate * duration), left = new Float32Array(length), right = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const time = index / sampleRate, levels = amplitudes(time);
    let sample = 0;
    frequencies.forEach((frequency, toneIndex) => { sample += levels[toneIndex] * Math.sin(2 * Math.PI * frequency * time); });
    left[index] = sample; right[index] = sample;
  }
  return [left, right];
}

test('case matrix is exactly 30 unique cases with pinned velocity conversions and C4 last', () => {
  const cases = runner.buildCaseMatrix();
  assert.equal(cases.length, 30);
  assert.equal(new Set(cases.map(item => item.id)).size, 30);
  assert.deepEqual(cases.slice(-3).map(item => item.velocityNormalized), [0.25, 0.55, 0.90]);
  assert.equal(cases[0].velocityNormalized, 14 / 127);
  assert.equal(cases[26].id, 'm106_v109');
  assert.equal(cases[27].pitchMidi, 60);
  assert.equal(cases[0].noteOffHostFrame, 28800);
  assert.equal(cases[27].noteOffHostFrame, null);
  assert.equal(runner.validateCaseMatrix(cases), true);
  assert.throws(() => runner.validateCaseMatrix(cases.slice(1)), /CASE_MATRIX_COUNT_MISMATCH/);
  assert.throws(() => runner.validateCaseMatrix([cases[0], ...cases.slice(1, 29), cases[0]]), /CASE_MATRIX_DUPLICATE/);
});

test('raw float32 parity detects one altered sample and signed zero', () => {
  const a = Buffer.alloc(12), b = Buffer.alloc(12);
  a.writeFloatLE(0, 0); b.writeFloatLE(-0, 0);
  a.writeFloatLE(0.25, 4); b.writeFloatLE(0.25, 4);
  a.writeFloatLE(-0.5, 8); b.writeFloatLE(-0.5, 8);
  assert.equal(runner.float32BitwiseEqual(a, b), false);
  b.writeFloatLE(0, 0);
  assert.equal(runner.float32BitwiseEqual(a, b), true);
  b.writeFloatLE(0.25000003, 4);
  assert.equal(runner.float32BitwiseEqual(a, b), false);
});

test('mock production failure counts the attempt, persists the partial record, and stops without retry', async () => {
  const state = manifest(), attempts = [], snapshots = [];
  await assert.rejects(runner.runFixedMatrix({
    cases: runner.buildCaseMatrix(), manifest: state, maxExecutions: 60,
    persist: () => snapshots.push(JSON.parse(JSON.stringify(state))),
    renderProductionCase: async item => { attempts.push(`production:${item.id}`); throw new Error('synthetic-render-failure'); },
    renderCaptureCase: async item => { attempts.push(`capture:${item.id}`); return {mock: true}; },
    compareCase: async () => ({status: 'PASS'}),
  }), /synthetic-render-failure/);
  assert.deepEqual(attempts, ['production:m080_v014']);
  assert.equal(state.execution.started, 1);
  assert.equal(state.execution.completed, 0);
  assert.equal(state.cases.length, 1);
  assert.equal(state.cases[0].executions.production.status, 'FAILED');
  assert.equal(state.status, 'BLOCKED');
  assert.ok(snapshots.length >= 2);
  assert.equal(snapshots[0].execution.started, 1);
  assert.equal(snapshots.at(-1).execution.started, 1);
});

test('mock bitwise pair failure stops before the next case', async () => {
  const state = manifest(), attempts = [];
  await assert.rejects(runner.runFixedMatrix({
    cases: runner.buildCaseMatrix(), manifest: state, maxExecutions: 60, persist() {},
    renderProductionCase: async item => { attempts.push(`production:${item.id}`); return {role: 'production'}; },
    renderCaptureCase: async item => { attempts.push(`capture:${item.id}`); return {role: 'capture'}; },
    compareCase: async () => { throw new Error('PAIR_PCM_BITWISE_PARITY_MISMATCH'); },
  }), /PAIR_PCM_BITWISE_PARITY_MISMATCH/);
  assert.deepEqual(attempts, ['production:m080_v014', 'capture:m080_v014']);
  assert.equal(state.execution.started, 2);
  assert.equal(state.execution.completed, 2);
  assert.equal(state.execution.pairedComplete, 0);
  assert.equal(state.cases.length, 1);
  assert.equal(state.cases[0].parity.status, 'FAIL');
});

test('mock matrix reaches exactly 60 attempts and 30 completed pairs', async () => {
  const state = manifest(); let attempts = 0, pairs = 0;
  await runner.runFixedMatrix({
    cases: runner.buildCaseMatrix(), manifest: state, maxExecutions: 60, persist() {},
    renderProductionCase: async item => { attempts++; return {role: 'production', id: item.id}; },
    renderCaptureCase: async item => { attempts++; return {role: 'capture', id: item.id}; },
    compareCase: async () => { pairs++; return {status: 'PASS'}; },
  });
  assert.equal(attempts, 60);
  assert.equal(pairs, 30);
  assert.equal(state.execution.started, 60);
  assert.equal(state.execution.completed, 60);
  assert.equal(state.execution.pairedComplete, 30);
  assert.equal(state.status, 'COMPLETE');
});

test('capture validator rejects missing taps, nonfinite trace, overflow, contact errors, and discontinuity', () => {
  const block = mockBlock();
  assert.equal(runner.validateCaptureBlock(block, 2), -1);
  const missing = mockBlock(); missing.taps.delete(0);
  assert.throws(() => runner.validateCaptureBlock(missing, 2), /CAPTURE_REQUIRED_TAP_MISSING_OR_SHAPE/);
  const nonfinite = mockBlock(); nonfinite.meta.nonfiniteCount = 1;
  assert.throws(() => runner.validateCaptureBlock(nonfinite, 2), /CAPTURE_TRACE_NONFINITE/);
  const overflow = mockBlock(); overflow.meta.overflowCount = 1;
  assert.throws(() => runner.validateCaptureBlock(overflow, 2), /CAPTURE_TRACE_OVERFLOW/);
  const invalidContact = {
    sampleIndex: 0, noteId: 1, activeBefore: 1, activeAfter: 1, activeLanes: 1, stringCount: 1,
    validMask: capture.CONTACT_VALID.solvePresent, guardHits: 0,
    force: 1, compressionBefore: 0, compressionAfter: 0, hammerVelocityBefore: 0, hammerVelocityAfter: 0,
    incidentVelocity: 0, relativeVelocity: 0, impedanceSum: 1, elasticForce: 0, energyResidual: 0,
    frozenHardness: 0, bridgeVelocity: 0, bridgeForce: 0, boardReturnVelocity: 0,
    lanes: [Array(9).fill(0), Array(9).fill(0), Array(9).fill(0)],
  };
  assert.throws(() => runner.validateContactRows([invalidContact], 0, 2), /CONTACT_SOLVE_INVALID/);
  invalidContact.validMask = 0;
  invalidContact.guardHits = 1;
  assert.throws(() => runner.validateContactRows([invalidContact], 0, 2), /CAPTURE_CONTACT_GUARD_HIT/);
  const continuity = new capture.BlockContinuity({sourceHead: 'h', captureWasmSha256: 's'});
  continuity.accept({sourceHead: 'h', captureWasmSha256: 's', startSample: 0, hostFrames: 2, internalFrames: 4,
    oversampleFactor: 2, overflowCount: 0, duplicateVoiceFrames: 0});
  assert.throws(() => continuity.accept({sourceHead: 'h', captureWasmSha256: 's', startSample: 5, hostFrames: 2,
    internalFrames: 4, oversampleFactor: 2, overflowCount: 0, duplicateVoiceFrames: 0}), /DISCONTINUITY/);
});

test('capture export preflight requires the complete capture ABI without a render', () => {
  assert.throws(() => capture.exportNames({}), /CAPTURE_EXPORTS_MISSING/);
  const names = [
    'soraoto_supersynth_acoustic_capture_begin_block', 'soraoto_supersynth_acoustic_capture_tap_count',
    'soraoto_supersynth_acoustic_capture_tap_value', 'soraoto_supersynth_acoustic_capture_contact_count',
    'soraoto_supersynth_acoustic_capture_contact_value', 'soraoto_supersynth_acoustic_capture_internal_frames',
    'soraoto_supersynth_acoustic_capture_host_frames', 'soraoto_supersynth_acoustic_capture_overflow_count',
    'soraoto_supersynth_acoustic_capture_nonfinite_count', 'soraoto_supersynth_acoustic_capture_duplicate_voice_frames',
    'soraoto_supersynth_acoustic_capture_oversample_factor', 'soraoto_supersynth_acoustic_capture_block_start_low',
    'soraoto_supersynth_acoustic_capture_block_start_high', 'soraoto_supersynth_acoustic_capture_reset_seed',
  ];
  const exports = Object.fromEntries(names.map(name => [name, () => 0]));
  assert.equal(capture.exportNames(exports), undefined);
});

test('stationary modal peaks can change dominance without inferred frequency motion', () => {
  const stereo = tone({frequencies: [440, 660], amplitudes: time => time < 0.25 ? [1, 0.05] : [0.05, 1]});
  const first = analyzer.analyzeSpectrum(stereo, 48000, 0, 0.16, 220);
  const last = analyzer.analyzeSpectrum(stereo, 48000, 0.34, 0.5, 220);
  const h2First = first.harmonics[1].acceptedPeaks[0];
  const h2Last = last.harmonics[1].acceptedPeaks[0];
  const h3First = first.harmonics[2].acceptedPeaks[0];
  const h3Last = last.harmonics[2].acceptedPeaks[0];
  assert.ok(Math.abs(h2First.frequencyHz - h2Last.frequencyHz) < 1);
  assert.ok(Math.abs(h3First.frequencyHz - h3Last.frequencyHz) < 1);
  assert.ok(h2First.relativePowerDb > h3First.relativePowerDb);
  assert.ok(h3Last.relativePowerDb > h2Last.relativePowerDb);
});

test('coherent chirp tracks frequency motion across 160ms windows', () => {
  const sampleRate = 48000, duration = 0.5, length = Math.floor(sampleRate * duration);
  const left = new Float32Array(length), right = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const time = index / sampleRate, frequency = 430 + 40 * time;
    const value = Math.sin(2 * Math.PI * (430 * time + 20 * time * time));
    left[index] = value; right[index] = value;
  }
  const tracks = analyzer.slidingWindows(duration).map(([start, end]) =>
    analyzer.analyzeSpectrum([left, right], sampleRate, start, end, 430).harmonics[0].acceptedPeaks[0].frequencyHz);
  assert.ok(tracks.at(-1) - tracks[0] > 8);
});

test('close tones below native resolution are not reported as resolved partials', () => {
  const stereo = tone({frequencies: [440, 441], amplitudes: () => [1, 1]});
  const track = analyzer.analyzeSpectrum(stereo, 48000, 0, 0.16, 440);
  assert.ok(track.nominalResolutionHz >= 6);
  assert.equal(track.harmonics[0].acceptedPeaks.length, 1);
});

test('matched native-rate spectra are normalized within each tap and retain harmonic ratios', () => {
  const stereo = tone({frequencies: [261.625565, 523.25113, 784.876695], amplitudes: () => [1, 0.35, 0.2]});
  const first = analyzer.analyzeSpectrum(stereo, 48000, 0, 0.16, 261.625565);
  const sameWindow = analyzer.analyzeSpectrum(stereo, 48000, 0, 0.16, 261.625565);
  const normalized = analyzer.normalizedBandSpectrum(first, 261.625565);
  const sameNormalized = analyzer.normalizedBandSpectrum(sameWindow, 261.625565);
  assert.equal(normalized.valid, true);
  assert.ok(Math.abs(normalized.frequencyBands.reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
  assert.deepEqual(normalized.h2ToH8OverH1.map(item => item.status), sameNormalized.h2ToH8OverH1.map(item => item.status));
  assert.ok(normalized.h2ToH8OverH1[0].ratio > 0);
  assert.ok(normalized.highFrequencyPowerFraction2To8kHz >= 0 && normalized.highFrequencyPowerFraction2To8kHz <= 1);
});

test('pitch analysis preserves estimator windows and native-rate held-window tracks', () => {
  const left = new Float32Array(48000 * 1.6), right = new Float32Array(left.length);
  for (let index = 0; index < left.length; index++) {
    left[index] = right[index] = 0.4 * Math.sin(2 * Math.PI * 880 * index / 48000);
  }
  const taps = {};
  for (const name of ['final', 'transverse', 'bridge_radiated', 'dry_mix', 'board_post_radiation']) {
    const rate = name === 'final' ? 48000 : 96000, frames = rate * 1.6, channel = new Float32Array(frames);
    for (let index = 0; index < frames; index++) channel[index] = Math.sin(2 * Math.PI * 880 * index / rate);
    taps[name] = {sampleRate: rate, channels: [channel]};
  }
  const result = analyzer.analyzeCasePitch({id: 'synthetic', pitchMidi: 81, velocityInput: 54,
    velocityNormalized: 54 / 127, velocityKind: 'midi-velocity-over-127', noteOffHostFrame: 28800},
  {sampleRate: 48000, channels: [left, right]}, taps);
  assert.deepEqual(result.estimator.windowPolicy, [[20, 240], [270, 490]]);
  assert.equal(result.independentSpectra.taps.final.slidingWindowCount, 23);
  assert.equal(result.independentSpectra.taps.transverse.sampleRate, 96000);
  assert.ok(result.independentSpectra.taps.transverse.fullWindow.nominalResolutionHz < 2);
});

test('estimator-only classification requires independent temporal stability', () => {
  const center = [14, 54, 109].map(velocity => {
    const windows = [0, 1, 2].map(index => {
      const harmonics = {};
      for (let harmonic = 1; harmonic <= 5; harmonic++) {
        const base = 880 * harmonic;
        const frequencyHz = harmonic === 1 ? [880, 889, 874][index] : base;
        harmonics[harmonic] = {peaks: [{accepted: true, frequencyHz, uncertaintyHz: 1,
          relativePowerDb: harmonic === 2 ? 0 : -harmonic}]};
      }
      return {windowSeconds: [index * 0.02, index * 0.02 + 0.16], nominalResolutionHz: 6.25,
        harmonics, acceptedPartials: [{harmonic: 2, relativePowerDb: 0}]};
    });
    return {
      case: {pitchMidi: 81, velocityNormalized: velocity / 127},
      estimator: {measurementValid: true, result: 'FAIL', estimatedF0Hz: 874, pitchErrorCents: -12,
        confidence: 1.1, actualWindows: []},
      independentSpectra: {taps: {final: {fullWindow: {nominalResolutionHz: 1.8,
        acceptedPartials: Array.from({length: 5}, (_, index) => ({harmonic: index + 1,
          frequencyHz: 880 * (index + 1), uncertaintyHz: 1})),
      }, slidingWindows: windows}}},
    };
  });
  const result = analyzer.findPitchMechanism(81, center, []);
  assert.equal(result.mechanism, 'INCONCLUSIVE');
  assert.equal(result.evidence.temporalH1Stability.every(item => !item.stableWithinUncertainty), true);
});

test('normalized derivative RMS is invariant to signal amplitude scaling', () => {
  const signal = new Float32Array(48000);
  const scaled = new Float32Array(48000);
  for (let index = 0; index < signal.length; index++) {
    signal[index] = Math.sin(index * 0.03) + 0.1 * Math.sin(index * 0.19);
    scaled[index] = signal[index] * 7;
  }
  const base = analyzer.normalizedDerivativeRms(signal, 0, 0.16, 48000);
  const higher = analyzer.normalizedDerivativeRms(scaled, 0, 0.16, 48000);
  assert.ok(Math.abs(base - higher) < 1e-6);
});

test('contact summary computes observed duration and signed/absolute force impulse', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'issue7-attribution-'));
  try {
    const file = path.join(root, 'contact.csv');
    fs.writeFileSync(file, 'internal_sample_index,time_seconds_at_96k,note_id,contact_active_before,contact_active_after,applied_force\n'
      + '0,0,1,0,0,0\n1,.001,1,1,1,1\n2,.002,1,1,1,2\n3,.003,1,1,1,2\n4,.004,1,1,0,1\n5,.005,1,0,0,0\n');
    const summary = await analyzer.readContactSummary(file, 1000);
    assert.equal(summary.rows, 6);
    assert.equal(summary.observedContactDurationSeconds, 0.004);
    assert.equal(summary.observedNonzeroForceDurationSeconds, 0.004);
    assert.equal(summary.force.signedImpulse, 0.006);
    assert.equal(summary.force.absoluteImpulse, 0.006);
    assert.equal(summary.force.peakAbsolute, 2);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
