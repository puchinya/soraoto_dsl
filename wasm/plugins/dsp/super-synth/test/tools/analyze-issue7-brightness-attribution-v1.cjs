'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const capture = require('./capture-grand-acoustic-diagnostics.cjs');
const runner = require('./capture-issue7-brightness-attribution-v1.cjs');
const pitchEstimator = require('./piano-pitch-estimator.cjs');

const SAMPLE_RATE = 48000;
const PITCHES = [80, 81, 82, 92, 93, 94, 104, 105, 106];
const TARGET_PITCHES = [81, 93, 105];
const VELOCITIES = [14, 54, 109];
const C4_VELOCITIES = [0.25, 0.55, 0.90];
const PITCH_TAPS = ['final', 'transverse', 'bridge_radiated', 'dry_mix', 'board_post_radiation'];
const C4_TAPS = [
  {name: 'bridge_force', role: 'force'},
  {name: 'transverse', role: 'transverse'},
  {name: 'bridge_radiated', role: 'bridge'},
  {name: 'board_post_radiation', role: 'board'},
  {name: 'final', role: 'final'},
];
const ATTACK_WINDOWS_SECONDS = [[0, 0.03], [0.03, 0.08], [0.08, 0.16]];
const WINDOW_LENGTH_SECONDS = 0.16;
const WINDOW_HOP_SECONDS = 0.02;
const PEAK_MIN_PROMINENCE_DB = 8;
const PEAK_RELATIVE_FLOOR_DB = -66;
const HARMONICS = 8;

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256'), stream = fs.createReadStream(file);
    stream.on('data', bytes => hash.update(bytes));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
function midiToHz(midi) { return 440 * 2 ** ((midi - 69) / 12); }
function nextPowerOfTwo(value) { let size = 1; while (size < value) size <<= 1; return size; }

function fft(real, imag) {
  const length = real.length;
  for (let i = 1, j = 0; i < length; i++) {
    let bit = length >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let size = 2; size <= length; size <<= 1) {
    const angle = -2 * Math.PI / size, wr0 = Math.cos(angle), wi0 = Math.sin(angle);
    for (let base = 0; base < length; base += size) {
      let wr = 1, wi = 0;
      for (let j = 0; j < size / 2; j++) {
        const even = base + j, odd = even + size / 2;
        const tr = wr * real[odd] - wi * imag[odd];
        const ti = wr * imag[odd] + wi * real[odd];
        real[odd] = real[even] - tr; imag[odd] = imag[even] - ti;
        real[even] += tr; imag[even] += ti;
        const nextWr = wr * wr0 - wi * wi0;
        wi = wr * wi0 + wi * wr0; wr = nextWr;
      }
    }
  }
}

function analyzeSpectrum(channels, sampleRate, startSeconds, endSeconds, expectedF0 = 261.625565) {
  if (!Array.isArray(channels) || channels.length < 1 || !(sampleRate > 0)
      || !(endSeconds > startSeconds) || channels.some(channel => !(channel instanceof Float32Array)))
    return {valid: false, reason: 'invalid-input'};
  const start = Math.floor(startSeconds * sampleRate), end = Math.min(...channels.map(channel => channel.length), Math.floor(endSeconds * sampleRate));
  const length = end - start;
  if (start < 0 || length < Math.max(32, Math.floor(sampleRate * 0.02))) return {valid: false, reason: 'window-too-short'};
  const fftSize = nextPowerOfTwo(length), binCount = fftSize / 2 + 1;
  const powers = new Float64Array(binCount);
  for (const channel of channels) {
    let mean = 0;
    for (let index = start; index < end; index++) mean += channel[index];
    mean /= length;
    const real = new Float64Array(fftSize), imag = new Float64Array(fftSize);
    for (let index = 0; index < length; index++) {
      const hann = 0.5 - 0.5 * Math.cos(2 * Math.PI * index / Math.max(1, length - 1));
      real[index] = (channel[start + index] - mean) * hann;
    }
    fft(real, imag);
    for (let bin = 0; bin < binCount; bin++) powers[bin] += (real[bin] ** 2 + imag[bin] ** 2) / channels.length;
  }
  const binHz = sampleRate / fftSize, resolutionHz = sampleRate / length;
  let maximumPower = 0;
  for (const power of powers) if (power > maximumPower) maximumPower = power;
  if (!(maximumPower > 0)) return {valid: false, reason: 'silent-window', sampleRate, startSeconds, endSeconds, length, fftSize, binHz, resolutionHz};
  const harmonics = [];
  for (let harmonic = 1; harmonic <= HARMONICS; harmonic++) {
    const center = expectedF0 * harmonic;
    if (center >= sampleRate / 2) {
      harmonics.push({harmonic, status: 'ABOVE_NYQUIST', expectedHz: center, peaks: []});
      continue;
    }
    const radiusHz = Math.max(expectedF0 * 0.45, binHz * 2);
    const low = Math.max(1, Math.floor((center - radiusHz) / binHz));
    const high = Math.min(binCount - 2, Math.ceil((center + radiusHz) / binHz));
    const candidates = [];
    for (let bin = low + 1; bin <= high - 1; bin++) {
      if (!(powers[bin] >= powers[bin - 1] && powers[bin] > powers[bin + 1])) continue;
      const before = Math.log(Math.max(powers[bin - 1], 1e-300));
      const middle = Math.log(Math.max(powers[bin], 1e-300));
      const after = Math.log(Math.max(powers[bin + 1], 1e-300));
      const denominator = before - 2 * middle + after;
      const fraction = Math.abs(denominator) > 1e-12
        ? Math.max(-0.5, Math.min(0.5, 0.5 * (before - after) / denominator)) : 0;
      const frequencyHz = (bin + fraction) * binHz;
      const sideband = [];
      for (let offset = 3; offset <= 8; offset++) {
        for (const sideBin of [bin - offset, bin + offset]) if (sideBin > 0 && sideBin < binCount - 1) sideband.push(powers[sideBin]);
      }
      sideband.sort((a, b) => a - b);
      const background = sideband.length ? sideband[Math.floor(sideband.length / 2)] : 0;
      const prominenceDb = 10 * Math.log10(Math.max(powers[bin], 1e-300) / Math.max(background, 1e-300));
      candidates.push({frequencyHz, power: powers[bin], prominenceDb,
        signalToSidebandRatioDb: prominenceDb, sourceBin: bin});
    }
    if (!candidates.length) {
      const bin = Math.max(low, Math.min(high, Math.round(center / binHz)));
      candidates.push({frequencyHz: bin * binHz, power: powers[bin], prominenceDb: -Infinity,
        signalToSidebandRatioDb: -Infinity, sourceBin: bin});
    }
    candidates.sort((a, b) => b.power - a.power);
    harmonics.push({harmonic, status: 'CANDIDATES', expectedHz: center, peaks: candidates.slice(0, 4)});
  }
  const strongestPower = Math.max(0, ...harmonics.flatMap(item => item.peaks.map(peak => peak.power)));
  let validPeakCount = 0;
  for (const item of harmonics) {
    for (const peak of item.peaks) {
      peak.relativePowerDb = 10 * Math.log10(Math.max(peak.power, 1e-300) / Math.max(strongestPower, 1e-300));
      peak.accepted = peak.prominenceDb >= PEAK_MIN_PROMINENCE_DB && peak.relativePowerDb >= PEAK_RELATIVE_FLOOR_DB;
      peak.rejection = peak.accepted ? null : peak.prominenceDb < PEAK_MIN_PROMINENCE_DB
        ? 'below-8db-local-prominence' : 'below-minus-66db-relative-power';
      peak.uncertaintyHz = Math.max(resolutionHz * 0.5,
        resolutionHz / (2 * Math.max(1, 10 ** (peak.prominenceDb / 20))));
      peak.uncertaintyMethod = 'diagnostic heuristic; not a confidence interval';
      peak.resolutionHz = resolutionHz;
      if (peak.accepted) validPeakCount++;
    }
    item.acceptedPeaks = item.peaks.filter(peak => peak.accepted);
    item.rejectedPeaks = item.peaks.filter(peak => !peak.accepted).map(({frequencyHz, relativePowerDb, prominenceDb, rejection}) =>
      ({frequencyHz, relativePowerDb, prominenceDb, rejection}));
    item.effectiveSeparationLimitHz = resolutionHz;
    if (item.acceptedPeaks.length > 1) item.acceptedPeaks = item.acceptedPeaks.filter((peak, index, all) =>
      index === 0 || Math.abs(peak.frequencyHz - all[0].frequencyHz) >= resolutionHz);
  }
  return {
    valid: validPeakCount > 0, reason: validPeakCount ? null : 'no-peaks-above-validity-floors',
    sampleRate, startSeconds, endSeconds, startFrame: start, endFrame: end, sampleCount: length,
    fftSize, binHz, nominalResolutionHz: resolutionHz, hannMainLobeApproxHz: 4 * resolutionHz,
    zeroPaddingUsed: fftSize !== length, maximumPower,
    peakCriteria: {minimumLocalProminenceDb: PEAK_MIN_PROMINENCE_DB, minimumRelativePowerDb: PEAK_RELATIVE_FLOOR_DB},
    powers,
    harmonics,
  };
}

function slidingWindows(durationSeconds, windowSeconds = WINDOW_LENGTH_SECONDS, hopSeconds = WINDOW_HOP_SECONDS) {
  if (durationSeconds < windowSeconds) return [];
  const windows = [];
  for (let start = 0; start + windowSeconds <= durationSeconds + 1e-12; start += hopSeconds)
    windows.push([Number(start.toFixed(6)), Number((start + windowSeconds).toFixed(6))]);
  return windows;
}

function getAcceptedPartial(track, harmonic) {
  return track.harmonics.find(item => item.harmonic === harmonic)?.acceptedPeaks?.[0] ?? null;
}

function summarizeTrack(track) {
  const accepted = track.harmonics.flatMap(item => item.acceptedPeaks.map(peak => ({
    harmonic: item.harmonic, frequencyHz: peak.frequencyHz,
    relativePowerDb: peak.relativePowerDb, prominenceDb: peak.prominenceDb,
    signalToSidebandRatioDb: peak.signalToSidebandRatioDb,
    uncertaintyHz: peak.uncertaintyHz, resolutionHz: peak.resolutionHz,
  })));
  const byHarmonic = Object.fromEntries(track.harmonics.map(item => [item.harmonic,
    item.status === 'ABOVE_NYQUIST' ? {status: item.status, expectedHz: item.expectedHz}
      : {status: item.acceptedPeaks.length ? 'ACCEPTED' : 'REJECTED_OR_AMBIGUOUS', expectedHz: item.expectedHz,
        peaks: item.peaks.map(peak => ({frequencyHz: peak.frequencyHz, relativePowerDb: peak.relativePowerDb,
          prominenceDb: peak.prominenceDb, signalToSidebandRatioDb: peak.signalToSidebandRatioDb,
          uncertaintyHz: peak.uncertaintyHz, uncertaintyMethod: peak.uncertaintyMethod,
          accepted: peak.accepted, rejection: peak.rejection})),
        resolvedSeparationLimitHz: item.effectiveSeparationLimitHz},
  ]));
  return {valid: track.valid, windowSeconds: [track.startSeconds, track.endSeconds], sampleRate: track.sampleRate,
    sampleCount: track.sampleCount, binSpacingHz: track.binHz, nominalResolutionHz: track.nominalResolutionHz,
    hannMainLobeApproxHz: track.hannMainLobeApproxHz, zeroPaddingUsed: track.zeroPaddingUsed,
    peakCriteria: track.peakCriteria, acceptedPartials: accepted, harmonics: byHarmonic};
}

function assessBeating(sliding) {
  const candidates = [];
  for (let harmonic = 1; harmonic <= HARMONICS; harmonic++) {
    const rows = sliding.map(window => {
      const peaks = window.harmonics?.[harmonic]?.peaks?.filter(peak => peak.accepted)
        ?.sort((a, b) => b.relativePowerDb - a.relativePowerDb) ?? [];
      return peaks.length >= 2 ? {timeSeconds: (window.windowSeconds[0] + window.windowSeconds[1]) / 2,
        first: peaks[0], second: peaks[1], resolutionHz: window.nominalResolutionHz} : null;
    }).filter(Boolean);
    if (!rows.length) continue;
    const separations = rows.map(row => Math.abs(row.first.frequencyHz - row.second.frequencyHz));
    const separationHz = separations.reduce((sum, value) => sum + value, 0) / separations.length;
    const resolutionHz = Math.max(...rows.map(row => row.resolutionHz));
    const amplitudeDifferenceDb = rows.map(row => row.first.relativePowerDb - row.second.relativePowerDb);
    const ratioSwingDb = Math.max(...amplitudeDifferenceDb) - Math.min(...amplitudeDifferenceDb);
    const observationSeconds = rows.length > 1 ? rows.at(-1).timeSeconds - rows[0].timeSeconds : 0;
    const resolved = separationHz >= resolutionHz;
    candidates.push({harmonic, status: resolved ? 'RESOLVED_CLOSE_PEAK_PAIR' : 'BELOW_NATIVE_RESOLUTION',
      separationHz, nominalResolutionHz: resolutionHz,
      predictedBeatPeriodSeconds: separationHz > 0 ? 1 / separationHz : null,
      observedAmplitudeDifferenceDb: amplitudeDifferenceDb,
      amplitudeDifferenceSwingDb: ratioSwingDb,
      beating: resolved && observationSeconds >= 2 / separationHz && ratioSwingDb >= 6
        ? 'POSSIBLE_AMPLITUDE_BEATING' : 'NOT_ESTABLISHED',
      observationSeconds, windowsWithResolvedPair: rows.length,
      note: 'A resolved spectral pair is not itself proof of beating or string-lane identity.'});
  }
  return {status: candidates.length ? 'CANDIDATES_REPORTED' : 'NO_RESOLVED_CLOSE_PEAK_PAIR', candidates};
}

function comparePartialTracks(center, neighbor, tapName = 'final') {
  const centerTrack = center.independentSpectra.taps[tapName], neighborTrack = neighbor.independentSpectra.taps[tapName];
  const full = [];
  for (let harmonic = 1; harmonic <= HARMONICS; harmonic++) {
    const find = track => track.fullWindow.harmonics?.[harmonic]?.peaks?.find(peak => peak.accepted) ?? null;
    const left = find(centerTrack), right = find(neighborTrack);
    full.push({harmonic,
      centerFrequencyHz: left?.frequencyHz ?? null, neighborFrequencyHz: right?.frequencyHz ?? null,
      frequencyDifferenceCents: left && right ? 1200 * Math.log2(left.frequencyHz / right.frequencyHz) : null,
      centerRelativeLevelDb: left?.relativePowerDb ?? null, neighborRelativeLevelDb: right?.relativePowerDb ?? null,
      relativeLevelDifferenceDb: left && right ? left.relativePowerDb - right.relativePowerDb : null,
      resolutionLimitHz: Math.max(centerTrack.fullWindow.nominalResolutionHz ?? 0, neighborTrack.fullWindow.nominalResolutionHz ?? 0),
    });
  }
  const windows = [];
  const count = Math.min(centerTrack.slidingWindows.length, neighborTrack.slidingWindows.length);
  for (let index = 0; index < count; index++) {
    const centerWindow = centerTrack.slidingWindows[index], neighborWindow = neighborTrack.slidingWindows[index];
    const partials = [];
    for (let harmonic = 1; harmonic <= HARMONICS; harmonic++) {
      const left = centerWindow.harmonics?.[harmonic]?.peaks?.find(peak => peak.accepted) ?? null;
      const right = neighborWindow.harmonics?.[harmonic]?.peaks?.find(peak => peak.accepted) ?? null;
      partials.push({harmonic, centerFrequencyHz: left?.frequencyHz ?? null,
        neighborFrequencyHz: right?.frequencyHz ?? null,
        frequencyDifferenceCents: left && right ? 1200 * Math.log2(left.frequencyHz / right.frequencyHz) : null,
        centerRelativeLevelDb: left?.relativePowerDb ?? null, neighborRelativeLevelDb: right?.relativePowerDb ?? null,
        relativeLevelDifferenceDb: left && right ? left.relativePowerDb - right.relativePowerDb : null,
        resolutionLimitHz: Math.max(centerWindow.nominalResolutionHz ?? 0, neighborWindow.nominalResolutionHz ?? 0)});
    }
    windows.push({windowSeconds: centerWindow.windowSeconds, partials});
  }
  return {tap: tapName, fullWindow: full, slidingWindowTracks: windows,
    levelBasis: 'partial level relative to the strongest accepted partial within each individual case; not an absolute amplitude comparison'};
}

function channelMix(wav) {
  if (wav.channels.length === 1) return [wav.channels[0]];
  return wav.channels;
}

function analyzeCasePitch(caseSpec, productionWav, tapWavs) {
  const estimate = pitchEstimator.estimatePianoPitch(productionWav.channels[0], productionWav.channels[1], {
    sampleRate: productionWav.sampleRate, expectedMidiPitch: caseSpec.pitchMidi,
    onsetIndex: 0, startMs: 20, endMs: 550,
  });
  const estimatorWindows = (estimate.window_results || []).map(window => ({
    startMs: window.start_ms, endMs: window.end_ms,
    startFrame: window.analysis_start_index ?? null, endFrame: window.analysis_end_index ?? null,
    estimatedF0Hz: window.estimated_f0 ?? null, fittedB: window.fitted_B ?? null,
    pitchErrorCents: window.pitch_error_cents ?? null, confidence: window.confidence_ratio ?? null,
    usablePartials: window.usable_partials ?? window.usable_partial_count ?? null,
    uncertaintyCents: window.estimated_uncertainty_cents ?? null,
  }));
  const heldSeconds = caseSpec.noteOffHostFrame == null ? 1.6 : caseSpec.noteOffHostFrame / SAMPLE_RATE;
  const tapTracks = {};
  for (const tapName of PITCH_TAPS) {
    const wav = tapWavs[tapName];
    if (!wav) throw new Error(`ANALYZER_REQUIRED_TAP_MISSING:${tapName}`);
    const channels = channelMix(wav), f0 = midiToHz(caseSpec.pitchMidi);
    const fullStart = Math.min(0.02, heldSeconds / 10), fullEnd = Math.max(fullStart + 0.02, heldSeconds - 0.02);
    const full = analyzeSpectrum(channels, wav.sampleRate, fullStart, fullEnd, f0);
    const windows = slidingWindows(heldSeconds);
    const sliding = windows.map(([start, end]) => ({startSeconds: start, endSeconds: end,
      ...summarizeTrack(analyzeSpectrum(channels, wav.sampleRate, start, end, f0))}));
    tapTracks[tapName] = {sampleRate: wav.sampleRate, channels: wav.channels.length,
      heldSeconds, fullWindow: full.valid ? summarizeTrack(full) : full,
      slidingWindows: sliding, slidingWindowCount: sliding.length, beatingAssessment: assessBeating(sliding)};
  }
  return {
    case: {id: caseSpec.id, pitchMidi: caseSpec.pitchMidi, velocityInput: caseSpec.velocityInput,
      velocityNormalized: caseSpec.velocityNormalized, velocityKind: caseSpec.velocityKind},
    estimator: {
      revision: estimate.pitch_estimator_revision ?? pitchEstimator.PITCH_ESTIMATOR_REVISION,
      result: estimate.result, measurementValid: estimate.measurement_valid,
      estimatedF0Hz: estimate.estimated_f0, pitchErrorCents: estimate.pitch_error_cents,
      fittedB: estimate.fitted_B, confidence: estimate.confidence_ratio,
      usablePartials: estimate.usable_partials, partialPeakFrequenciesHz: estimate.partial_peak_frequencies_hz,
      uncertaintyCents: estimate.estimated_uncertainty_cents, windowPitchSpreadCents: estimate.window_pitch_spread_cents,
      estimatorDisagreementCents: estimate.estimator_disagreement_cents, reason: estimate.reason,
      actualWindows: estimatorWindows,
      windowPolicy: pitchEstimator.defaultAnalysisWindows(midiToHz(caseSpec.pitchMidi), 20),
    },
    independentSpectra: {
      window: 'full held-note window and 160ms Hann windows at 20ms hops; native tap sample rate',
      nyquistHzByTap: Object.fromEntries(PITCH_TAPS.map(name => [name, tapTracks[name].sampleRate / 2])),
      taps: tapTracks,
    },
  };
}

function normalizedDerivativeRms(signal, startSeconds, endSeconds, sampleRate) {
  const start = Math.max(1, Math.floor(startSeconds * sampleRate));
  const end = Math.min(signal.length, Math.floor(endSeconds * sampleRate));
  let derivativeSquares = 0, signalSquares = 0, count = 0;
  for (let index = start; index < end; index++) {
    const sample = signal[index], difference = sample - signal[index - 1];
    derivativeSquares += difference * difference;
    signalSquares += sample * sample;
    count++;
  }
  return count ? Math.sqrt(derivativeSquares / count) / Math.max(1e-12, Math.sqrt(signalSquares / count)) : null;
}

function normalizedBandSpectrum(track, expectedF0) {
  if (!track.valid) return {valid: false, reason: track.reason};
  const maxBin = Math.min(track.powers.length - 1, Math.floor(8000 / track.binHz));
  let total = 0, high = 0;
  for (let bin = 1; bin <= maxBin; bin++) {
    total += track.powers[bin];
    if (bin * track.binHz >= 2000) high += track.powers[bin];
  }
  if (!(total > 1e-24)) return {valid: false, reason: 'below-absolute-power-floor', totalPower: total};
  const minimumHz = 20, maximumHz = 8000, count = 64, bandPowers = Array(count).fill(0);
  const logRange = Math.log(maximumHz / minimumHz);
  let below20Hz = 0;
  for (let bin = 1; bin <= maxBin; bin++) {
    const frequency = bin * track.binHz;
    if (frequency < minimumHz) { below20Hz += track.powers[bin]; continue; }
    const band = Math.min(count - 1, Math.floor(Math.log(frequency / minimumHz) / logRange * count));
    bandPowers[band] += track.powers[bin];
  }
  bandPowers[0] += below20Hz;
  const bands = bandPowers.map(power => power / total);
  const h1Item = track.harmonics.find(item => item.harmonic === 1);
  const h1 = h1Item?.acceptedPeaks?.[0];
  const harmonicRatios = [];
  for (let harmonic = 2; harmonic <= HARMONICS; harmonic++) {
    const item = track.harmonics.find(candidate => candidate.harmonic === harmonic);
    const peak = item?.acceptedPeaks?.[0];
    harmonicRatios.push({harmonic, status: item?.status ?? 'MISSING',
      ratio: h1 && peak ? peak.power / Math.max(h1.power, 1e-300) : null,
      ratioDb: h1 && peak ? 10 * Math.log10(Math.max(peak.power, 1e-300) / Math.max(h1.power, 1e-300)) : null,
      validity: h1 && peak ? 'VALID' : 'INVALID_OR_BELOW_FLOOR'});
  }
  return {valid: true, normalization: 'sum power over 0-8kHz equals 1', totalPower: total,
    frequencyBands: bands, frequencyBandEdgesHz: {minimum: 0, logarithmicBandsFromHz: minimumHz, maximum: maximumHz, count,
      sub20HzPowerIncludedInFirstBand: true},
    h2ToH8OverH1: harmonicRatios,
    highFrequencyPowerFraction2To8kHz: high / total,
    validityFloor: {absoluteTotalPower: 1e-24, peakRelativeFloorDb: PEAK_RELATIVE_FLOOR_DB,
      localProminenceDb: PEAK_MIN_PROMINENCE_DB},
    spectralResolutionHz: track.nominalResolutionHz,
    nyquistHz: track.sampleRate / 2,
    expectedF0Hz: expectedF0,
  };
}

async function readContactSummary(file, actualInternalRate) {
  const input = fs.createReadStream(file, {encoding: 'utf8'});
  const lines = readline.createInterface({input, crlfDelay: Infinity});
  let header = null, rowCount = 0, activeRows = 0, forceRows = 0;
  let forcePeakPositive = 0, forcePeakNegative = 0, forcePeakAbsolute = 0;
  let signedForceSum = 0, absoluteForceSum = 0;
  let firstActiveSample = null, lastActiveSample = null, firstForceSample = null, lastForceSample = null;
  for await (const line of lines) {
    if (!header) { header = line.split(','); continue; }
    if (!line) continue;
    const values = line.split(','), get = name => Number(values[header.indexOf(name)]);
    const sample = get('internal_sample_index'), activeBefore = get('contact_active_before'), activeAfter = get('contact_active_after');
    const force = get('applied_force');
    if (![sample, activeBefore, activeAfter, force].every(Number.isFinite)) throw new Error('CONTACT_CSV_REQUIRED_FIELD_INVALID');
    rowCount++;
    if (activeBefore || activeAfter) {
      activeRows++;
      firstActiveSample ??= sample; lastActiveSample = sample;
    }
    if (force !== 0) {
      forceRows++;
      firstForceSample ??= sample; lastForceSample = sample;
    }
    forcePeakPositive = Math.max(forcePeakPositive, force);
    forcePeakNegative = Math.min(forcePeakNegative, force);
    forcePeakAbsolute = Math.max(forcePeakAbsolute, Math.abs(force));
    signedForceSum += force;
    absoluteForceSum += Math.abs(force);
  }
  if (!header || rowCount === 0 || !(actualInternalRate > 0)) throw new Error('CONTACT_CSV_EMPTY_OR_RATE_INVALID');
  return {
    rows: rowCount, activeRows, nonzeroForceRows: forceRows, actualInternalRate,
    force: {peakPositive: forcePeakPositive, peakNegative: forcePeakNegative, peakAbsolute: forcePeakAbsolute,
      signedImpulse: signedForceSum / actualInternalRate, absoluteImpulse: absoluteForceSum / actualInternalRate,
      units: 'force samples divided by observed internal sample rate'},
    observedContactDurationSeconds: firstActiveSample == null ? null : (lastActiveSample - firstActiveSample + 1) / actualInternalRate,
    observedNonzeroForceDurationSeconds: firstForceSample == null ? null : (lastForceSample - firstForceSample + 1) / actualInternalRate,
    activeSampleBounds: firstActiveSample == null ? null : [firstActiveSample, lastActiveSample],
    nonzeroForceSampleBounds: firstForceSample == null ? null : [firstForceSample, lastForceSample],
  };
}

async function verifyFile(file, record, label) {
  if (!fs.existsSync(file)) throw new Error(`ANALYSIS_FILE_MISSING:${label}`);
  const stat = fs.statSync(file), hash = await sha256File(file);
  if (stat.size !== record.bytes || hash !== record.sha256) throw new Error(`ANALYSIS_FILE_HASH_MISMATCH:${label}`);
  return {bytes: stat.size, sha256: hash};
}

async function analyzeC4(cases, artifactRoot) {
  const velocityResults = [];
  for (const velocity of C4_VELOCITIES) {
    const caseResult = cases.find(item => item.case.pitchMidi === 60 && item.case.velocityNormalized === velocity);
    if (!caseResult) throw new Error(`C4_CASE_MISSING:${velocity}`);
    const base = path.join(artifactRoot, 'cases', caseResult.case.id, 'capture');
    const finalWav = capture.readFloatWav(fs.readFileSync(path.join(base, 'final.wav')));
    const readback = caseResult.capture.readback;
    const actualRate = caseResult.capture.internalFrames / (caseResult.capture.hostFrames / SAMPLE_RATE);
    const contact = await readContactSummary(path.join(base, 'contact.csv'), actualRate);
    const spectra = {};
    for (const tap of C4_TAPS) {
      const wav = capture.readFloatWav(fs.readFileSync(path.join(base, `${tap.name}.wav`)));
      const windows = [];
      for (const [start, end] of ATTACK_WINDOWS_SECONDS) {
        const track = analyzeSpectrum(channelMix(wav), wav.sampleRate, start, end, midiToHz(60));
        windows.push({windowSeconds: [start, end], sampleRate: wav.sampleRate,
          normalizedSpectrum: normalizedBandSpectrum(track, midiToHz(60))});
      }
      spectra[tap.role] = {tap: tap.name, nativeSampleRate: wav.sampleRate, channels: wav.channels.length, windows};
    }
    velocityResults.push({
      case: caseResult.case, readback, outputFrames: finalWav.frames,
      actualRate: {hostRate: SAMPLE_RATE, internalRate: actualRate, internalFrames: caseResult.capture.internalFrames,
        oversampleFactor: caseResult.capture.oversampleFactor},
      normalizedDerivativeRms: Object.fromEntries([[0, 0.16], ...ATTACK_WINDOWS_SECONDS].map(([start, end]) =>
        [`${Math.round(start * 1000)}-${Math.round(end * 1000)}ms`, normalizedDerivativeRms(finalWav.channels[0], start, end, finalWav.sampleRate)])),
      contact, normalizedSpectra: spectra,
    });
  }
  const soft = velocityResults.find(item => item.case.velocityNormalized === 0.25);
  const medium = velocityResults.find(item => item.case.velocityNormalized === 0.55);
  const hard = velocityResults.find(item => item.case.velocityNormalized === 0.90);
  const brightnessRatio = hard.normalizedDerivativeRms['0-160ms'] / Math.max(1e-12, soft.normalizedDerivativeRms['0-160ms']);
  const attackContrasts = Object.fromEntries(['0-30ms', '30-80ms', '80-160ms'].map(window => [window, {
    soft: soft.normalizedDerivativeRms[window], medium: medium.normalizedDerivativeRms[window], hard: hard.normalizedDerivativeRms[window],
    mediumToSoft: medium.normalizedDerivativeRms[window] / Math.max(1e-12, soft.normalizedDerivativeRms[window]),
    hardToMedium: hard.normalizedDerivativeRms[window] / Math.max(1e-12, medium.normalizedDerivativeRms[window]),
    hardToSoft: hard.normalizedDerivativeRms[window] / Math.max(1e-12, soft.normalizedDerivativeRms[window]),
  }]));
  const tapContrast = {};
  for (const tap of C4_TAPS) {
    const getFraction = item => item.normalizedSpectra[tap.role].windows.map(window => window.normalizedSpectrum.highFrequencyPowerFraction2To8kHz);
    const softFractions = getFraction(soft), mediumFractions = getFraction(medium), hardFractions = getFraction(hard);
    tapContrast[tap.role] = {
      tap: tap.name,
      highFrequencyFraction2To8kHz: ATTACK_WINDOWS_SECONDS.map(([start, end], index) => ({
        windowSeconds: [start, end], soft: softFractions[index], medium: mediumFractions[index], hard: hardFractions[index],
        hardMinusSoft: Number.isFinite(hardFractions[index]) && Number.isFinite(softFractions[index])
          ? hardFractions[index] - softFractions[index] : null,
        validity: Number.isFinite(hardFractions[index]) && Number.isFinite(softFractions[index]) ? 'VALID' : 'INCONCLUSIVE',
      })),
      comparability: 'normalized within this tap; raw units are not compared across taps',
    };
  }
  const ratioPass = brightnessRatio > 1.25;
  let mechanism = 'INCONCLUSIVE';
  const forceContrast = tapContrast.force.highFrequencyFraction2To8kHz[1].hardMinusSoft;
  const finalContrast = tapContrast.final.highFrequencyFraction2To8kHz[1].hardMinusSoft;
  const transverseContrast = tapContrast.transverse.highFrequencyFraction2To8kHz[1].hardMinusSoft;
  if (Number.isFinite(forceContrast) && Math.abs(forceContrast) > 0.015
      && Number.isFinite(transverseContrast) && Math.abs(transverseContrast) > 0.015
      && Number.isFinite(finalContrast) && Math.abs(finalContrast) > 0.015
      && Math.sign(forceContrast) === Math.sign(transverseContrast)
      && Math.sign(transverseContrast) === Math.sign(finalContrast)) {
    mechanism = 'velocity-dependent high-frequency contrast is already present in model force and remains measurable in transverse motion and final output';
  }
  return {
    metric: {name: 'left normalized derivative-RMS ratio, hard over soft', startSeconds: 0, endSeconds: 0.16,
      ratio: brightnessRatio, threshold: 1.25, status: ratioPass ? 'PASS_METRIC_ONLY' : 'FAIL_METRIC_ONLY'},
    matchedAttackWindows: attackContrasts,
    tapByTapHighFrequencyContrast: tapContrast,
    cases: velocityResults,
    evidenceSupportedMechanismOrInconclusive: mechanism,
    note: 'This is an attribution diagnostic. The brightness ratio alone is not causal evidence or product acceptance.'
  };
}

function correlation(a, b) {
  if (a.length !== b.length || a.length < 3) return null;
  const meanA = a.reduce((sum, value) => sum + value, 0) / a.length;
  const meanB = b.reduce((sum, value) => sum + value, 0) / b.length;
  let numerator = 0, denomA = 0, denomB = 0;
  for (let index = 0; index < a.length; index++) {
    const da = a[index] - meanA, db = b[index] - meanB;
    numerator += da * db; denomA += da * da; denomB += db * db;
  }
  return denomA > 0 && denomB > 0 ? numerator / Math.sqrt(denomA * denomB) : null;
}

function findPitchMechanism(targetPitch, group, neighbors) {
  const center = group.filter(item => item.case.pitchMidi === targetPitch);
  const centerFinal = center.map(item => item.independentSpectra.taps.final);
  let coherentMotion = false, stationaryDominanceShift = false, estimatorOnly = false;
  const motionEvidence = [], dominanceEvidence = [], partialStabilityEvidence = [];
  for (let centerIndex = 0; centerIndex < centerFinal.length; centerIndex++) {
    const track = centerFinal[centerIndex];
    const windows = track.slidingWindows;
    if (windows.length < 3) continue;
    const arrays = [];
    for (let harmonic = 1; harmonic <= 5; harmonic++) {
      const series = windows.map(window => {
        const item = window.harmonics?.[harmonic];
        const peak = item?.peaks?.find(candidate => candidate.accepted);
        return peak ? 1200 * Math.log2(peak.frequencyHz / (midiToHz(targetPitch) * harmonic)) : null;
      });
      const valid = series.filter(Number.isFinite);
      if (valid.length >= 3) arrays.push({harmonic, series, rangeCents: Math.max(...valid) - Math.min(...valid)});
    }
    const moving = arrays.filter(item => item.rangeCents > 5);
    partialStabilityEvidence.push({velocityNormalized: center[centerIndex].case.velocityNormalized,
      trackedHarmonics: arrays.map(item => ({harmonic: item.harmonic, rangeCents: item.rangeCents})),
      stableHarmonicCount: arrays.filter(item => item.rangeCents <= 5).length,
      stableToFiveCents: arrays.filter(item => item.rangeCents <= 5).length >= 3});
    if (moving.length >= 3) {
      const correlations = moving.slice(1).map(item => correlation(moving[0].series.filter(Number.isFinite), item.series.filter(Number.isFinite))).filter(Number.isFinite);
      if (correlations.length >= 2 && correlations.filter(value => value >= 0.8).length >= 2) {
        coherentMotion = true;
        motionEvidence.push({harmonics: moving.map(item => item.harmonic), rangesCents: moving.map(item => item.rangeCents), correlations});
      }
    }
    const winnerByWindow = windows.map(window => {
      const present = window.acceptedPartials || [];
      return present.sort((a, b) => b.relativePowerDb - a.relativePowerDb)[0]?.harmonic ?? null;
    });
    if (winnerByWindow.filter((value, index) => index > 0 && value != null && value !== winnerByWindow[index - 1]).length > 0) {
      const frequencyRanges = arrays.map(item => item.rangeCents);
      if (frequencyRanges.length >= 3 && frequencyRanges.every(range => range <= 5)) {
        stationaryDominanceShift = true;
        dominanceEvidence.push({velocity: center[centerIndex].case.velocityNormalized,
          dominantHarmonicByWindow: winnerByWindow, partialFrequencyRangesCents: frequencyRanges});
      }
    }
  }
  const failingEstimator = center.some(item => !item.estimator.measurementValid || item.estimator.result !== 'PASS');
  const centerTracks = centerFinal.flatMap(track => track.fullWindow.acceptedPartials || []);
  const f0Peaks = centerTracks.filter(item => item.harmonic === 1);
  const stableExpectedH1 = f0Peaks.length >= 2 && f0Peaks.every(item =>
    Math.abs(1200 * Math.log2(item.frequencyHz / midiToHz(targetPitch))) <= 15
      && item.uncertaintyHz <= Math.max(2, midiToHz(targetPitch) * (2 ** (15 / 1200) - 1)));
  const temporalH1Stability = centerFinal.map((track, index) => {
    const samples = track.slidingWindows.map(window => {
      const peak = window.harmonics?.[1]?.peaks?.find(item => item.accepted);
      return peak ? {frequencyHz: peak.frequencyHz, uncertaintyHz: peak.uncertaintyHz} : null;
    }).filter(Boolean);
    const valuesCents = samples.map(item => 1200 * Math.log2(item.frequencyHz / midiToHz(targetPitch)));
    const rangeCents = valuesCents.length ? Math.max(...valuesCents) - Math.min(...valuesCents) : null;
    const uncertaintyCents = samples.length ? Math.max(...samples.map(item =>
      1200 * Math.log2(1 + item.uncertaintyHz / Math.max(item.frequencyHz, 1e-12)))) : null;
    const allowedRangeCents = uncertaintyCents == null ? null : 2 * uncertaintyCents;
    return {velocityNormalized: center[index].case.velocityNormalized, samples: samples.length,
      rangeCents, uncertaintyCents, allowedRangeCents,
      stableWithinUncertainty: rangeCents != null && allowedRangeCents != null && rangeCents <= allowedRangeCents};
  });
  const independentPartialsStable = partialStabilityEvidence.length === center.length
    && partialStabilityEvidence.every(item => item.stableToFiveCents);
  const temporalH1Stable = temporalH1Stability.length === center.length
    && temporalH1Stability.every(item => item.stableWithinUncertainty);
  if (failingEstimator && stableExpectedH1 && temporalH1Stable && independentPartialsStable) estimatorOnly = true;
  const neighborRows = neighbors.map(item => ({
    pitchMidi: item.case.pitchMidi, velocityNormalized: item.case.velocityNormalized,
    estimatedF0Hz: item.estimator.estimatedF0Hz, pitchErrorCents: item.estimator.pitchErrorCents,
    result: item.estimator.result,
  }));
  let mechanism = 'INCONCLUSIVE', reason = 'available spectra do not distinguish a physical frequency change, a stationary mode-weight change, or estimator-only error with the required resolution';
  if (coherentMotion) {
    mechanism = 'coherent partial-frequency motion'; reason = 'at least three independently tracked partials move together beyond nominal spectral resolution';
  } else if (stationaryDominanceShift) {
    mechanism = 'stationary partial peaks changing dominance'; reason = 'dominant partial changes while the resolved partial frequency tracks remain within 5 cents';
  } else if (estimatorOnly) {
    mechanism = 'pitch-estimator-only discrepancy'; reason = 'the unchanged estimator reports a non-pass while independent H1 and at least three other partial tracks remain temporally stable within their stated uncertainty';
  }
  return {
    pitchMidi: targetPitch, mechanism, evidence: {reason, motionEvidence, dominanceEvidence,
      partialStabilityEvidence, temporalH1Stability,
      centerEstimator: center.map(item => ({velocityNormalized: item.case.velocityNormalized,
        estimatedF0Hz: item.estimator.estimatedF0Hz, pitchErrorCents: item.estimator.pitchErrorCents,
        result: item.estimator.result, confidence: item.estimator.confidence,
        actualWindows: item.estimator.actualWindows})),
      neighborControls: neighborRows,
      resolutionLimit: 'Hann-window nominal resolution 1/window-duration; no per-lane trajectory inferred from aggregate transverse tap'},
    confidence: coherentMotion || stationaryDominanceShift || estimatorOnly ? 'EVIDENCE_SUPPORTED_WITH_DECLARED_LIMITS' : 'INCONCLUSIVE',
  };
}

async function analyzeManifest(inputFile, outputFile) {
  if (path.resolve(inputFile) === path.resolve(outputFile)) throw new Error('INPUT_AND_OUTPUT_MUST_DIFFER');
  if (!fs.existsSync(inputFile)) throw new Error(`INPUT_MANIFEST_MISSING:${inputFile}`);
  if (fs.existsSync(outputFile)) throw new Error('ANALYSIS_OUTPUT_ALREADY_EXISTS');
  const manifest = JSON.parse(fs.readFileSync(inputFile, 'utf8'));
  if (manifest.status !== 'COMPLETE' || manifest.execution?.pairedComplete !== 30
      || manifest.execution?.started !== 60 || manifest.execution?.completed !== 60) throw new Error('CAPTURE_MANIFEST_NOT_COMPLETE_30_PAIRS');
  const artifactRoot = manifest.artifactRoot;
  const matrix = runner.buildCaseMatrix();
  runner.validateCaseMatrix(matrix);
  if (manifest.cases.length !== 30) throw new Error('CAPTURE_CASE_LIST_COUNT');
  const caseAnalyses = [];
  const expectedById = new Map(matrix.map(item => [item.id, item]));
  for (const entry of manifest.cases) {
    const expected = expectedById.get(entry.id);
    if (!expected || JSON.stringify(expected) !== JSON.stringify(entry.input) || entry.status !== 'COMPLETE'
        || entry.parity?.status !== 'PASS') throw new Error(`CAPTURE_CASE_INVALID:${entry.id}`);
    const production = entry.executions.production.result, diagnostic = entry.executions.capture.result;
    const productionPath = path.join(artifactRoot, 'cases', entry.id, 'production', 'final.wav');
    await verifyFile(productionPath, production.wav, `${entry.id}:production-final`);
    const productionWav = capture.readFloatWav(fs.readFileSync(productionPath));
    const capturePath = path.join(artifactRoot, 'cases', entry.id, 'capture');
    const tapWavs = {};
    for (const tap of capture.TAP_SPECS) {
      const tapPath = path.join(capturePath, tap.file);
      await verifyFile(tapPath, diagnostic.files[tap.name], `${entry.id}:${tap.name}`);
      tapWavs[tap.name] = capture.readFloatWav(fs.readFileSync(tapPath));
    }
    await verifyFile(path.join(capturePath, 'contact.csv'), diagnostic.contact, `${entry.id}:contact`);
    const productionPayload = runner.wavPayload(productionPath).payload;
    const capturePayload = runner.wavPayload(path.join(capturePath, 'final.wav')).payload;
    if (!runner.float32BitwiseEqual(productionPayload, capturePayload)) throw new Error(`ANALYZER_PCM_PARITY_MISMATCH:${entry.id}`);
    caseAnalyses.push(analyzeCasePitch(expected, productionWav, tapWavs));
  }
  const groupFindings = [];
  for (const targetPitch of TARGET_PITCHES) {
    for (const velocity of VELOCITIES) {
      const center = caseAnalyses.find(item => item.case.pitchMidi === targetPitch && item.case.velocityInput === velocity);
      const neighbors = [targetPitch - 1, targetPitch + 1].map(pitch => caseAnalyses.find(item =>
        item.case.pitchMidi === pitch && item.case.velocityInput === velocity)).filter(Boolean);
      if (!center || neighbors.length !== 2) throw new Error(`PITCH_NEIGHBOR_SET_INCOMPLETE:${targetPitch}/${velocity}`);
      const centerHz = center.estimator.estimatedF0Hz;
      groupFindings.push({centerPitchMidi: targetPitch, velocityInput: velocity,
        estimator: {estimatedF0Hz: centerHz, pitchErrorCents: center.estimator.pitchErrorCents,
          fittedB: center.estimator.fittedB, confidence: center.estimator.confidence,
          result: center.estimator.result, windows: center.estimator.actualWindows},
        neighborComparisons: neighbors.map(neighbor => ({pitchMidi: neighbor.case.pitchMidi,
          estimatedF0Hz: neighbor.estimator.estimatedF0Hz,
          measuredStepCents: Number.isFinite(centerHz) && Number.isFinite(neighbor.estimator.estimatedF0Hz)
            ? 1200 * Math.log2(centerHz / neighbor.estimator.estimatedF0Hz) : null,
          expectedMagnitudeCents: 100, estimatorResult: neighbor.estimator.result,
          finalPartialFrequencyAndAmplitudeTracks: comparePartialTracks(center, neighbor, 'final'),
          beatingAssessment: center.independentSpectra.taps.final.beatingAssessment})),
        spectralResolutionByTap: Object.fromEntries(PITCH_TAPS.map(name => [name,
          center.independentSpectra.taps[name].fullWindow.nominalResolutionHz ?? null])),
      });
    }
  }
  const pitchMechanisms = TARGET_PITCHES.map(target => {
    const center = caseAnalyses.filter(item => item.case.pitchMidi === target);
    const neighbors = caseAnalyses.filter(item => item.case.pitchMidi === target - 1 || item.case.pitchMidi === target + 1);
    return findPitchMechanism(target, center, neighbors);
  });
  const c4 = await analyzeC4(manifest.cases.map(entry => ({
    case: entry.input,
    capture: entry.executions.capture.result,
  })), artifactRoot);
  const supported = pitchMechanisms.filter(item => item.mechanism !== 'INCONCLUSIVE').length +
    (c4.evidenceSupportedMechanismOrInconclusive === 'INCONCLUSIVE' ? 0 : 1);
  const nextAction = supported === 0
    ? 'Review this retained evidence with the PR reviewer and decide whether a separately approved, non-iterative diagnostic is warranted.'
    : 'Use the evidence-supported mechanism summaries to select one code-review target; do not launch another render campaign from this result.';
  const result = {
    schemaVersion: 1,
    contract: manifest.contract,
    sourceHead: manifest.source.head,
    productInputPin: manifest.source.productPin,
    runnerSha256: manifest.runner.sha256,
    captureManifest: {sha256: await sha256File(inputFile), bytes: fs.statSync(inputFile).size,
      startedExecutions: manifest.execution.started, completedExecutions: manifest.execution.completed,
      pairedCases: manifest.execution.pairedComplete, exactPcmParity: '30/30 raw float32 stereo payloads bitwise equal'},
    productionAcceptance: 'NOT CLAIMED',
    thresholds: {brightnessRatio: 1.25, pitchCents: [8, 15, 10],
      pitchEstimatorRevision: pitchEstimator.PITCH_ESTIMATOR_REVISION,
      peakProminenceDb: PEAK_MIN_PROMINENCE_DB, relativePeakFloorDb: PEAK_RELATIVE_FLOOR_DB},
    pitchEstimatorAndNeighbors: {cases: caseAnalyses, comparisons: groupFindings, findings: pitchMechanisms},
    c4VelocityAndTapAttribution: c4,
    coverage: {caseCount: caseAnalyses.length, pitches: PITCHES, velocities: VELOCITIES,
      c4VelocitiesLiteral: C4_VELOCITIES, analyzedPitchTaps: PITCH_TAPS,
      c4SpectralTaps: C4_TAPS.map(item => item.name),
      missingLaneSeparation: 'Aggregate transverse is not used to infer per-lane trajectories; unresolved close peaks remain unresolved.'},
    terminalDecision: {mechanismCountSupported: supported, nextAction},
    limitations: [
      'No raw reference comparison or acceptance gate is included.',
      'A peak split smaller than the native Hann resolution is not described as resolved unison.',
      'Spectral ratio changes locate evidence within a tap; they do not establish causal DSP ownership by themselves.',
      'The C4 metric retains the unchanged left-channel normalized derivative-RMS calculation over 0-160ms and the existing 1.25 threshold.',
    ],
  };
  fs.mkdirSync(path.dirname(path.resolve(outputFile)), {recursive: true, mode: 0o700});
  fs.writeFileSync(outputFile, `${JSON.stringify(result, null, 2)}\n`, {flag: 'wx', mode: 0o600});
  return result;
}

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!['--input', '--output'].includes(key) || result[key]) throw new Error(`ANALYZER_ARGUMENT_INVALID:${key}`);
    result[key] = argv[++index];
    if (!result[key] || result[key].startsWith('--')) throw new Error(`ANALYZER_ARGUMENT_VALUE_MISSING:${key}`);
  }
  if (!result['--input'] || !result['--output']) throw new Error('ANALYZER_INPUT_AND_OUTPUT_REQUIRED');
  return {input: path.resolve(result['--input']), output: path.resolve(result['--output'])};
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  return analyzeManifest(args.input, args.output);
}

if (require.main === module) {
  main().then(result => process.stdout.write(`${JSON.stringify({status: 'COMPLETE', terminalDecision: result.terminalDecision}, null, 2)}\n`))
    .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}

module.exports = {
  analyzeSpectrum, slidingWindows, summarizeTrack, normalizedDerivativeRms, normalizedBandSpectrum,
  readContactSummary, analyzeCasePitch, assessBeating, comparePartialTracks, findPitchMechanism, analyzeC4, analyzeManifest, parseArgs, main,
};
