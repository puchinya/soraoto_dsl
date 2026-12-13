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
const C4_ATTACK_TAPS = [
  'bridge_force', 'transverse', 'bridge_radiated', 'longitudinal', 'contact_transient', 'dry_mix',
  'voice_pre_filter', 'voice_post_filter', 'board_pre_radiation', 'board_post_radiation',
  'board_drive_bmt', 'pre_decimation', 'pre_guard', 'final',
];
const APPROVED_CAPTURE = Object.freeze({
  contract: 'ISSUE7_ACOUSTIC_ATTRIBUTION_V1_APPROVED',
  sourceHead: '79ac5ef889d0cce9f6cc43df0e343870fa701c40',
  productPin: '5492f7e866005c46ce0d357e46974e8ffbbf0a0a',
  runnerSha256: 'dad3967f9bb640796a6b518ee3be399b8d04f1ad8f063a640236358ad75b8199',
  productionWasmSha256: 'a019a388c1d8799617e65c9e2354fddebeef6f638bfde01cfcf4b899609c8a55',
  captureWasmSha256: '6cecc50b7174c47702a099951499f96884d9f0bbc50fb94154301da5d420ad4b',
  toolchainSha256: '9a914f35f4cc91e9918d1747e03845641902a400ba1efa18868847726cd56862',
});
const ATTACK_WINDOWS_SECONDS = [[0, 0.03], [0.03, 0.08], [0.08, 0.16]];
const WINDOW_LENGTH_SECONDS = 0.16;
const WINDOW_HOP_SECONDS = 0.02;
const PEAK_MIN_PROMINENCE_DB = 8;
const PEAK_RELATIVE_FLOOR_DB = -66;
const HARMONICS = 8;
const ANALYZER_SCHEMA_VERSION = 2;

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
      peak.criterionAccepted = peak.prominenceDb >= PEAK_MIN_PROMINENCE_DB && peak.relativePowerDb >= PEAK_RELATIVE_FLOOR_DB;
      peak.accepted = false;
      peak.rejection = peak.criterionAccepted ? null : peak.prominenceDb < PEAK_MIN_PROMINENCE_DB
        ? 'below-8db-local-prominence' : 'below-minus-66db-relative-power';
      peak.uncertaintyHz = Math.max(resolutionHz * 0.5,
        resolutionHz / (2 * Math.max(1, 10 ** (peak.prominenceDb / 20))));
      peak.uncertaintyMethod = 'diagnostic heuristic; not a confidence interval';
      peak.resolutionHz = resolutionHz;
    }
    const eligible = item.peaks.filter(peak => peak.criterionAccepted);
    for (const peak of eligible) {
      const separations = eligible.filter(other => other !== peak).map(other => Math.abs(other.frequencyHz - peak.frequencyHz));
      peak.nearestEligibleSeparationHz = separations.length ? Math.min(...separations) : null;
      peak.resolutionStatus = peak.nearestEligibleSeparationHz != null
          && peak.nearestEligibleSeparationHz < 4 * resolutionHz
        ? 'AMBIGUOUS_UNRESOLVED' : 'RESOLVED_CANDIDATE';
      peak.accepted = peak.resolutionStatus === 'RESOLVED_CANDIDATE';
      if (!peak.accepted) peak.rejection = 'within-hann-main-lobe-of-another-eligible-peak';
    }
    item.acceptedPeaks = item.peaks.filter(peak => peak.accepted);
    item.rejectedPeaks = item.peaks.filter(peak => !peak.accepted).map(({frequencyHz, relativePowerDb,
      prominenceDb, criterionAccepted, resolutionStatus, rejection}) =>
      ({frequencyHz, relativePowerDb, prominenceDb, criterionAccepted, resolutionStatus, rejection}));
    item.effectiveSeparationLimitHz = 4 * resolutionHz;
    item.candidateState = !eligible.length ? 'NO_ELIGIBLE_PEAK'
      : item.acceptedPeaks.length === eligible.length ? 'RESOLVED'
        : item.acceptedPeaks.length ? 'PARTLY_RESOLVED' : 'AMBIGUOUS_UNRESOLVED';
    validPeakCount += item.acceptedPeaks.length;
  }
  return {
    valid: validPeakCount > 0, reason: validPeakCount ? null : 'no-resolved-peaks-above-validity-floors',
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
  if (!track || !Array.isArray(track.harmonics)) return {valid: false, reason: track?.reason ?? 'invalid-spectrum-track',
    windowSeconds: track?.startSeconds != null && track?.endSeconds != null ? [track.startSeconds, track.endSeconds] : null,
    sampleRate: track?.sampleRate ?? null, sampleCount: track?.sampleCount ?? null,
    nominalResolutionHz: track?.nominalResolutionHz ?? null};
  const accepted = track.harmonics.flatMap(item => item.acceptedPeaks.map(peak => ({
    harmonic: item.harmonic, frequencyHz: peak.frequencyHz,
    power: peak.power,
    relativePowerDb: peak.relativePowerDb, prominenceDb: peak.prominenceDb,
    signalToSidebandRatioDb: peak.signalToSidebandRatioDb,
    uncertaintyHz: peak.uncertaintyHz, resolutionHz: peak.resolutionHz,
  })));
  const byHarmonic = Object.fromEntries(track.harmonics.map(item => [item.harmonic,
    item.status === 'ABOVE_NYQUIST' ? {status: item.status, expectedHz: item.expectedHz}
      : {status: item.candidateState, expectedHz: item.expectedHz,
        peaks: item.peaks.map(peak => ({frequencyHz: peak.frequencyHz, relativePowerDb: peak.relativePowerDb,
          power: peak.power,
          prominenceDb: peak.prominenceDb, signalToSidebandRatioDb: peak.signalToSidebandRatioDb,
          uncertaintyHz: peak.uncertaintyHz, uncertaintyMethod: peak.uncertaintyMethod,
          criterionAccepted: peak.criterionAccepted, resolutionStatus: peak.resolutionStatus,
          nearestEligibleSeparationHz: peak.nearestEligibleSeparationHz ?? null,
          accepted: peak.accepted, rejection: peak.rejection})),
        resolvedSeparationLimitHz: item.effectiveSeparationLimitHz},
  ]));
  return {valid: track.valid, windowSeconds: [track.startSeconds, track.endSeconds], sampleRate: track.sampleRate,
    sampleCount: track.sampleCount, binSpacingHz: track.binHz, nominalResolutionHz: track.nominalResolutionHz,
    hannMainLobeApproxHz: track.hannMainLobeApproxHz, zeroPaddingUsed: track.zeroPaddingUsed,
    peakCriteria: track.peakCriteria, acceptedPartials: accepted, harmonics: byHarmonic};
}

function windowKey(window) {
  const bounds = window.windowSeconds ?? [window.startSeconds, window.endSeconds];
  return Array.isArray(bounds) && bounds.length === 2 ? `${Number(bounds[0]).toFixed(6)}:${Number(bounds[1]).toFixed(6)}` : null;
}

function alignByWindowTime(left, right) {
  const leftByKey = new Map(left.map((item, index) => [windowKey(item), {item, index}]).filter(([key]) => key));
  const rightByKey = new Map(right.map((item, index) => [windowKey(item), {item, index}]).filter(([key]) => key));
  const keys = [...leftByKey.keys()].filter(key => rightByKey.has(key)).sort();
  return {
    matches: keys.map(key => ({key, left: leftByKey.get(key).item, right: rightByKey.get(key).item,
      leftIndex: leftByKey.get(key).index, rightIndex: rightByKey.get(key).index})),
    leftOnly: [...leftByKey.keys()].filter(key => !rightByKey.has(key)).sort(),
    rightOnly: [...rightByKey.keys()].filter(key => !leftByKey.has(key)).sort(),
  };
}

function fitLinearMetric(observations, key) {
  const meanTime = observations.reduce((sum, item) => sum + item.timeSeconds, 0) / observations.length;
  const meanValue = observations.reduce((sum, item) => sum + item[key], 0) / observations.length;
  let covariance = 0, variance = 0;
  for (const item of observations) {
    covariance += (item.timeSeconds - meanTime) * (item[key] - meanValue);
    variance += (item.timeSeconds - meanTime) ** 2;
  }
  const slopePerSecond = variance > 0 ? covariance / variance : 0;
  return {slopePerSecond, intercept: meanValue - slopePerSecond * meanTime};
}

function fitLinearFrequency(observations) {
  const fit = fitLinearMetric(observations, 'frequencyHz');
  return {slopeHzPerSecond: fit.slopePerSecond, interceptHz: fit.intercept};
}

function heldOutModelScore(observations, predict, key = 'frequencyHz') {
  const normalizedSquares = observations.map(item => {
    const sigma = key === 'frequencyHz'
      ? Math.max(item.uncertaintyHz ?? 0, (item.nominalResolutionHz ?? 0) * 0.5, 1e-9)
      : Math.max(item.powerDbUncertainty ?? 3, 1e-9);
    return ((item[key] - predict(item.timeSeconds)) / sigma) ** 2;
  });
  return Math.sqrt(normalizedSquares.reduce((sum, value) => sum + value, 0) / normalizedSquares.length);
}

function fitBoundedFrequencyModels(observations) {
  const ordered = [...observations].sort((a, b) => a.windowIndex - b.windowIndex);
  if (ordered.length < 9) return {status: 'INSUFFICIENT_RESOLVED_WINDOWS', observationCount: ordered.length};
  const contiguous = ordered.every((item, index) => index === 0 || item.windowIndex === ordered[index - 1].windowIndex + 1);
  if (!contiguous) return {status: 'GAPPED_MODE_TRACK_NOT_FIT', observationCount: ordered.length};
  const trainCount = Math.floor(ordered.length * 2 / 3);
  const train = ordered.slice(0, trainCount), heldOut = ordered.slice(trainCount);
  if (train.length < 6 || heldOut.length < 3) return {status: 'INSUFFICIENT_HELD_OUT_WINDOWS', observationCount: ordered.length};
  const stationaryHz = train.reduce((sum, item) => sum + item.frequencyHz, 0) / train.length;
  const movingFit = fitLinearFrequency(train);
  const amplitudeObservations = ordered.filter(item => Number.isFinite(item.powerDb));
  if (amplitudeObservations.length < 9) return {status: 'INSUFFICIENT_DAMPED_MODAL_AMPLITUDE_WINDOWS', observationCount: ordered.length};
  const amplitudeTrain = amplitudeObservations.slice(0, Math.floor(amplitudeObservations.length * 2 / 3));
  const amplitudeHeldOut = amplitudeObservations.slice(Math.floor(amplitudeObservations.length * 2 / 3));
  const amplitudeFit = fitLinearMetric(amplitudeTrain, 'powerDb');
  const heldOutDampedPowerNormalizedRms = heldOutModelScore(amplitudeHeldOut,
    time => amplitudeFit.intercept + amplitudeFit.slopePerSecond * time, 'powerDb');
  const stationaryScore = heldOutModelScore(heldOut, () => stationaryHz);
  const movingScore = heldOutModelScore(heldOut, time => movingFit.interceptHz + movingFit.slopeHzPerSecond * time);
  const fullSpanSeconds = ordered.at(-1).timeSeconds - ordered[0].timeSeconds;
  const predictedMotionHz = Math.abs(movingFit.slopeHzPerSecond * fullSpanSeconds);
  const maximumReportedUncertaintyHz = Math.max(...ordered.map(item => item.uncertaintyHz ?? 0));
  const status = movingScore <= 1.5 && stationaryScore >= 2 && heldOutDampedPowerNormalizedRms <= 2
      && predictedMotionHz >= 2 * maximumReportedUncertaintyHz
    ? 'MOVING_FREQUENCY_SUPPORTED'
    : stationaryScore <= 1.5 && movingScore <= 2 && heldOutDampedPowerNormalizedRms <= 2
      ? 'STATIONARY_FREQUENCY_SUPPORTED' : 'INCONCLUSIVE';
  return {
    status, observationCount: ordered.length, contiguous,
    trainingWindowBounds: [train[0].windowSeconds, train.at(-1).windowSeconds],
    heldOutWindowBounds: [heldOut[0].windowSeconds, heldOut.at(-1).windowSeconds],
    heldOutStationaryNormalizedRms: stationaryScore, heldOutLinearNormalizedRms: movingScore,
    linearSlopeHzPerSecond: movingFit.slopeHzPerSecond, predictedMotionHz,
    modalFamily: 'bounded same-harmonic tone with exponential power envelope; modes are fit independently then reported as a multi-tone set',
    heldOutDampedPowerNormalizedRms, powerDbSlopePerSecond: amplitudeFit.slopePerSecond,
    powerDecayTimeConstantSeconds: amplitudeFit.slopePerSecond < 0 ? -8.685889638 / amplitudeFit.slopePerSecond : null,
    powerDbUncertaintyFloor: 3,
    maximumReportedUncertaintyHz,
    uncertaintyBasis: 'reported peak heuristic with native nominal-resolution half-bin floor; not a confidence interval',
    decisionRule: 'moving requires held-out linear frequency RMS <=1.5, stationary frequency RMS >=2, damped-power RMS <=2, and fitted span >=2x the maximum reported uncertainty; stationary requires frequency RMS <=1.5, linear RMS <=2, and damped-power RMS <=2',
  };
}

function trackHarmonicModes(slidingWindows) {
  const byHarmonic = {};
  for (let harmonic = 1; harmonic <= HARMONICS; harmonic++) {
    const tracks = [];
    for (let windowIndex = 0; windowIndex < slidingWindows.length; windowIndex++) {
      const window = slidingWindows[windowIndex];
      const item = window.harmonics?.[harmonic];
      const candidates = (item?.peaks ?? []).filter(peak => peak.accepted)
        .sort((a, b) => a.frequencyHz - b.frequencyHz);
      const previous = tracks.filter(track => track.observations.at(-1)?.windowIndex === windowIndex - 1);
      const matchPairs = [];
      for (const track of previous) {
        const last = track.observations.at(-1);
        for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
          const candidate = candidates[candidateIndex];
          const distanceHz = Math.abs(last.frequencyHz - candidate.frequencyHz);
          const gateHz = Math.max((last.uncertaintyHz ?? 0) + (candidate.uncertaintyHz ?? 0),
            Math.max(last.nominalResolutionHz ?? 0, window.nominalResolutionHz ?? 0) * 0.5);
          if (distanceHz <= gateHz) matchPairs.push({track, candidate, candidateIndex, distanceHz});
        }
      }
      matchPairs.sort((a, b) => a.distanceHz - b.distanceHz);
      const assignedTracks = new Set(), assignedCandidates = new Set();
      for (const match of matchPairs) {
        if (assignedTracks.has(match.track) || assignedCandidates.has(match.candidateIndex)) continue;
        assignedTracks.add(match.track); assignedCandidates.add(match.candidateIndex);
        match.track.observations.push(modeObservation(window, windowIndex, match.candidate));
      }
      for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
        if (assignedCandidates.has(candidateIndex)) continue;
        const track = {id: `h${harmonic}-mode-${tracks.length + 1}`, harmonic, observations: []};
        track.observations.push(modeObservation(window, windowIndex, candidates[candidateIndex]));
        tracks.push(track);
      }
    }
    byHarmonic[harmonic] = tracks.map(track => ({...track,
      coverageFraction: slidingWindows.length ? track.observations.length / slidingWindows.length : 0,
      frequencyModels: fitBoundedFrequencyModels(track.observations)}));
  }
  return byHarmonic;
}

function modeObservation(window, windowIndex, peak) {
  const bounds = window.windowSeconds ?? [window.startSeconds, window.endSeconds];
  return {windowIndex, windowSeconds: bounds,
    timeSeconds: (bounds[0] + bounds[1]) / 2, frequencyHz: peak.frequencyHz,
    relativePowerDb: peak.relativePowerDb, powerDb: Number.isFinite(peak.power) && peak.power > 0 ? 10 * Math.log10(peak.power) : null,
    powerDbUncertainty: 3, uncertaintyHz: peak.uncertaintyHz,
    nominalResolutionHz: window.nominalResolutionHz,
    hannMainLobeApproxHz: window.hannMainLobeApproxHz,
    candidateResolutionStatus: peak.resolutionStatus};
}

function assessSameHarmonicPeakDynamics(modeTracks) {
  const candidatePairs = [];
  for (const [harmonicText, tracks] of Object.entries(modeTracks)) {
    const harmonic = Number(harmonicText);
    for (let leftIndex = 0; leftIndex < tracks.length; leftIndex++) {
      for (let rightIndex = leftIndex + 1; rightIndex < tracks.length; rightIndex++) {
        const left = tracks[leftIndex], right = tracks[rightIndex];
        const aligned = alignByWindowTime(left.observations, right.observations);
        if (aligned.matches.length < 4) continue;
        const levelDifferences = aligned.matches.map(match =>
          match.left.relativePowerDb - match.right.relativePowerDb);
        const orderChanges = levelDifferences.some((value, index) => index > 0
          && Math.sign(value) !== Math.sign(levelDifferences[index - 1]));
        const swingDb = Math.max(...levelDifferences) - Math.min(...levelDifferences);
        if (!orderChanges || swingDb < 6) continue;
        candidatePairs.push({harmonic, leftModeId: left.id, rightModeId: right.id,
          matchedWindowCount: aligned.matches.length, missingFromLeft: aligned.leftOnly,
          missingFromRight: aligned.rightOnly, amplitudeDifferenceDb: levelDifferences,
          amplitudeDifferenceSwingDb: swingDb,
          leftFrequencyModel: left.frequencyModels.status, rightFrequencyModel: right.frequencyModels.status,
          interpretation: left.frequencyModels.status === 'STATIONARY_FREQUENCY_SUPPORTED'
              && right.frequencyModels.status === 'STATIONARY_FREQUENCY_SUPPORTED'
            ? 'stationary same-harmonic candidate amplitudes exchange rank; beating and unison identity are not inferred'
            : 'same-harmonic candidate amplitudes exchange rank, but at least one frequency model is unresolved'});
      }
    }
  }
  return {status: candidatePairs.length ? 'SAME_HARMONIC_AMPLITUDE_EXCHANGE_CANDIDATES' : 'NO_RESOLVED_SAME_HARMONIC_AMPLITUDE_EXCHANGE',
    beatingOrUnisonClaim: 'NOT_INFERRED', candidatePairs};
}

function comparePartialTracks(center, neighbor, tapName = 'final') {
  const centerTrack = center.independentSpectra.taps[tapName], neighborTrack = neighbor.independentSpectra.taps[tapName];
  const pairHarmonics = (leftTrack, rightTrack) => Array.from({length: HARMONICS}, (_, index) => {
    const harmonic = index + 1;
    const left = leftTrack.harmonics?.[harmonic]?.peaks?.filter(peak => peak.accepted) ?? [];
    const right = rightTrack.harmonics?.[harmonic]?.peaks?.filter(peak => peak.accepted) ?? [];
    const candidates = [];
    for (let leftIndex = 0; leftIndex < left.length; leftIndex++) for (let rightIndex = 0; rightIndex < right.length; rightIndex++)
      candidates.push({leftIndex, rightIndex, distanceHz: Math.abs(left[leftIndex].frequencyHz - right[rightIndex].frequencyHz)});
    candidates.sort((a, b) => a.distanceHz - b.distanceHz);
    const usedLeft = new Set(), usedRight = new Set(), matches = [];
    for (const candidate of candidates) {
      if (usedLeft.has(candidate.leftIndex) || usedRight.has(candidate.rightIndex)) continue;
      usedLeft.add(candidate.leftIndex); usedRight.add(candidate.rightIndex);
      const a = left[candidate.leftIndex], b = right[candidate.rightIndex];
      matches.push({centerFrequencyHz: a.frequencyHz, neighborFrequencyHz: b.frequencyHz,
        frequencyDifferenceCents: 1200 * Math.log2(a.frequencyHz / b.frequencyHz),
        centerRelativeLevelDb: a.relativePowerDb, neighborRelativeLevelDb: b.relativePowerDb,
        absoluteFrequencyDifferenceHz: candidate.distanceHz});
    }
    return {harmonic, resolvedMatches: matches,
      unmatchedCenterFrequenciesHz: left.filter((_, peakIndex) => !usedLeft.has(peakIndex)).map(peak => peak.frequencyHz),
      unmatchedNeighborFrequenciesHz: right.filter((_, peakIndex) => !usedRight.has(peakIndex)).map(peak => peak.frequencyHz),
      ambiguousCenterCandidateCount: leftTrack.harmonics?.[harmonic]?.peaks?.filter(peak => !peak.accepted && peak.criterionAccepted).length ?? 0,
      ambiguousNeighborCandidateCount: rightTrack.harmonics?.[harmonic]?.peaks?.filter(peak => !peak.accepted && peak.criterionAccepted).length ?? 0,
      resolutionLimitHz: Math.max(leftTrack.hannMainLobeApproxHz ?? 0, rightTrack.hannMainLobeApproxHz ?? 0)};
  });
  const full = pairHarmonics(centerTrack.fullWindow, neighborTrack.fullWindow);
  const alignedWindows = alignByWindowTime(centerTrack.slidingWindows, neighborTrack.slidingWindows);
  const windows = alignedWindows.matches.map(match => {
    return {windowSeconds: match.left.windowSeconds, partials: pairHarmonics(match.left, match.right)};
  });
  const alignedEstimatorWindows = alignByWindowTime(centerTrack.estimatorWindowSpectra, neighborTrack.estimatorWindowSpectra);
  const estimatorWindows = alignedEstimatorWindows.matches.map(match => ({windowSeconds: match.left.windowSeconds,
    partials: pairHarmonics(match.left, match.right)}));
  return {tap: tapName, fullHeldWindow: full, exactEstimatorWindows: estimatorWindows, slidingWindowTracks: windows,
    alignment: {matchedWindowCount: alignedWindows.matches.length, leftOnly: alignedWindows.leftOnly, rightOnly: alignedWindows.rightOnly},
    estimatorWindowAlignment: {matchedWindowCount: alignedEstimatorWindows.matches.length,
      centerOnly: alignedEstimatorWindows.leftOnly, neighborOnly: alignedEstimatorWindows.rightOnly},
    identityBasis: 'closest resolved frequencies within the same harmonic only; no lane identity or cross-harmonic matching',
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
      windowSeconds: [start, end],
      ...summarizeTrack(analyzeSpectrum(channels, wav.sampleRate, start, end, f0))}));
    const estimatorWindowSpectra = estimatorWindows.map(window => {
      if (!Number.isFinite(window.startMs) || !Number.isFinite(window.endMs) || window.endMs <= window.startMs)
        return {startMs: window.startMs, endMs: window.endMs, status: 'INVALID_ESTIMATOR_WINDOW'};
      const startSeconds = window.startMs / 1000, endSeconds = window.endMs / 1000;
      const spectrum = summarizeTrack(analyzeSpectrum(channels, wav.sampleRate, startSeconds, endSeconds, f0));
      return {startMs: window.startMs, endMs: window.endMs, windowSeconds: [startSeconds, endSeconds], ...spectrum};
    });
    const modeTracks = trackHarmonicModes(sliding);
    tapTracks[tapName] = {sampleRate: wav.sampleRate, channels: wav.channels.length,
      heldSeconds, fullWindowSeconds: [fullStart, fullEnd],
      fullWindow: summarizeTrack(full),
      estimatorWindowSpectra, slidingWindows: sliding, slidingWindowCount: sliding.length,
      modeTracks, sameHarmonicPeakDynamics: assessSameHarmonicPeakDynamics(modeTracks)};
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

function normalizedBandSpectrum(track, expectedF0, {includeHarmonicRatios = true} = {}) {
  if (!track || !track.powers || !(track.binHz > 0)) return {valid: false, reason: track?.reason ?? 'missing-spectrum-power'};
  const maxBin = Math.min(track.powers.length - 1, Math.floor(8000 / track.binHz));
  let total = 0, high = 0, weightedFrequency = 0;
  for (let bin = 1; bin <= maxBin; bin++) {
    const frequency = bin * track.binHz, power = track.powers[bin];
    total += power;
    weightedFrequency += frequency * power;
    if (frequency >= 2000) high += power;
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
  const harmonicRatios = includeHarmonicRatios ? [] : null;
  if (includeHarmonicRatios) for (let harmonic = 2; harmonic <= HARMONICS; harmonic++) {
    const item = track.harmonics.find(candidate => candidate.harmonic === harmonic);
    const peak = item?.acceptedPeaks?.[0];
    harmonicRatios.push({harmonic, status: item?.candidateState ?? item?.status ?? 'MISSING',
      ratio: h1 && peak ? peak.power / Math.max(h1.power, 1e-300) : null,
      ratioDb: h1 && peak ? 10 * Math.log10(Math.max(peak.power, 1e-300) / Math.max(h1.power, 1e-300)) : null,
      validity: h1 && peak ? 'VALID' : 'INVALID_OR_BELOW_FLOOR'});
  }
  return {valid: true, normalization: 'sum power over 0-8kHz equals 1', totalPower: total,
    frequencyBands: bands, frequencyBandEdgesHz: {minimum: 0, logarithmicBandsFromHz: minimumHz, maximum: maximumHz, count,
      sub20HzPowerIncludedInFirstBand: true},
    h2ToH8OverH1: harmonicRatios,
    harmonicRatioState: includeHarmonicRatios ? 'ANALYZED_FOR_PITCHED_SIGNAL' : 'NOT_APPLICABLE_NONPERIODIC_FORCE',
    highFrequencyPowerFraction2To8kHz: high / total,
    spectralCentroid0To8kHzHz: weightedFrequency / total,
    validityFloor: {absoluteTotalPower: 1e-24, peakRelativeFloorDb: PEAK_RELATIVE_FLOOR_DB,
      localProminenceDb: PEAK_MIN_PROMINENCE_DB},
    spectralResolutionHz: track.nominalResolutionHz,
    nyquistHz: track.sampleRate / 2,
    expectedF0Hz: expectedF0,
  };
}

function analyzePulseAlignedForce(signal, sampleRate, fftSize) {
  if (!(signal instanceof Float32Array) || !(sampleRate > 0) || !Number.isInteger(fftSize))
    return {valid: false, reason: 'invalid-pulse-input'};
  let first = -1, last = -1, nonzeroSamples = 0, peakAbsolute = 0, peakPositive = 0, peakNegative = 0;
  let signedSum = 0, absoluteSum = 0;
  for (let index = 0; index < signal.length; index++) {
    const value = signal[index];
    if (!Number.isFinite(value)) return {valid: false, reason: 'nonfinite-force-sample', sampleIndex: index};
    signedSum += value; absoluteSum += Math.abs(value); peakAbsolute = Math.max(peakAbsolute, Math.abs(value));
    peakPositive = Math.max(peakPositive, value); peakNegative = Math.min(peakNegative, value);
    if (value !== 0) { first = first < 0 ? index : first; last = index; nonzeroSamples++; }
  }
  if (first < 0) return {valid: false, reason: 'zero-force-pulse'};
  const spanSamples = last - first + 1;
  if (fftSize < spanSamples) return {valid: false, reason: 'common-fft-too-short', spanSamples, fftSize};
  const real = new Float64Array(fftSize), imag = new Float64Array(fftSize);
  for (let index = 0; index < spanSamples; index++) real[index] = signal[first + index];
  fft(real, imag);
  const binHz = sampleRate / fftSize, maxBin = Math.min(fftSize / 2, Math.floor(8000 / binHz));
  let totalPower = 0, highPower = 0, weightedFrequencyPower = 0;
  for (let bin = 1; bin <= maxBin; bin++) {
    const power = real[bin] ** 2 + imag[bin] ** 2, frequency = bin * binHz;
    totalPower += power; weightedFrequencyPower += frequency * power;
    if (frequency >= 2000) highPower += power;
  }
  return {
    valid: totalPower > 0, startSample: first, endSampleExclusive: last + 1,
    nonzeroSupportSamples: nonzeroSamples, spanSamples,
    nonzeroSupportDurationSeconds: nonzeroSamples / sampleRate,
    spanDurationSeconds: spanSamples / sampleRate,
    contactForcePeakPositive: peakPositive, contactForcePeakNegative: peakNegative,
    contactForcePeakAbsolute: peakAbsolute,
    signedImpulse: signedSum / sampleRate, absoluteImpulse: absoluteSum / sampleRate,
    units: 'model-force samples divided by observed sample rate; not calibrated SI force',
    fft: {kind: 'rectangular pulse support with zero padding', fftSize, binSpacingHz: binHz,
      zeroPaddingSamples: fftSize - spanSamples, dcExcludedFromShapeNormalization: true},
    shapeNormalizedSpectrum: totalPower > 0 ? {
      normalization: 'one-sided power over 0-8kHz sums to 1; DC excluded; no time taper',
      spectralCentroid0To8kHzHz: weightedFrequencyPower / totalPower,
      highFrequencyPowerFraction2To8kHz: highPower / totalPower,
    } : null,
  };
}

async function readContactSummary(file, actualInternalRate) {
  const input = fs.createReadStream(file, {encoding: 'utf8'});
  const lines = readline.createInterface({input, crlfDelay: Infinity});
  const requiredColumns = ['internal_sample_index', 'time_seconds_at_96k', 'note_id',
    'contact_active_before', 'contact_active_after', 'applied_force'];
  let header = null, rowCount = 0, activeBeforeRows = 0, activeAfterRows = 0, activeUnionRows = 0, forceRows = 0;
  let forcePeakPositive = 0, forcePeakNegative = 0, forcePeakAbsolute = 0;
  let signedForceSum = 0, absoluteForceSum = 0;
  let firstBeforeSample = null, lastBeforeSample = null, firstAfterSample = null, lastAfterSample = null;
  let firstActiveSample = null, lastActiveSample = null, firstForceSample = null, lastForceSample = null;
  let previousSample = null, sampleCadences = [], recordedTimeRows = 0, missingTimeRows = 0;
  for await (const line of lines) {
    if (!header) {
      header = line.split(',');
      const missing = requiredColumns.filter(name => !header.includes(name));
      if (missing.length) throw new Error(`CONTACT_CSV_REQUIRED_COLUMNS_MISSING:${missing.join(',')}`);
      continue;
    }
    if (!line) continue;
    const values = line.split(','), get = name => Number(values[header.indexOf(name)]);
    const sample = get('internal_sample_index');
    const timeText = values[header.indexOf('time_seconds_at_96k')]?.trim() ?? '';
    const timeSeconds = timeText === '' ? null : Number(timeText);
    const noteId = get('note_id'), activeBefore = get('contact_active_before'), activeAfter = get('contact_active_after');
    const force = get('applied_force');
    if (![sample, noteId, activeBefore, activeAfter, force].every(Number.isFinite)
        || (timeSeconds != null && !Number.isFinite(timeSeconds))
        || !Number.isInteger(sample) || !Number.isInteger(noteId) || ![0, 1].includes(activeBefore) || ![0, 1].includes(activeAfter))
      throw new Error('CONTACT_CSV_REQUIRED_FIELD_INVALID');
    if (timeSeconds == null) missingTimeRows++;
    else {
      recordedTimeRows++;
      if (Math.abs(timeSeconds - sample / actualInternalRate) > 0.5 / actualInternalRate)
        throw new Error('CONTACT_CSV_TIME_SAMPLE_MISMATCH');
    }
    if (previousSample != null) {
      const cadence = sample - previousSample;
      if (!(cadence > 0)) throw new Error('CONTACT_CSV_SAMPLE_ORDER_INVALID');
      sampleCadences.push(cadence);
    }
    previousSample = sample;
    rowCount++;
    if (activeBefore) { activeBeforeRows++; firstBeforeSample ??= sample; lastBeforeSample = sample; }
    if (activeAfter) { activeAfterRows++; firstAfterSample ??= sample; lastAfterSample = sample; }
    if (activeBefore || activeAfter) {
      activeUnionRows++;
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
  const sortedCadence = sampleCadences.slice().sort((a, b) => a - b);
  const medianCadence = sortedCadence.length
    ? sortedCadence[Math.floor(sortedCadence.length / 2)] : null;
  const impulseCadenceFrames = medianCadence ?? 1;
  const sampledDuration = count => medianCadence == null ? count / actualInternalRate
    : count * medianCadence / actualInternalRate;
  return {
    rows: rowCount, sampleCadenceFramesMedian: medianCadence,
    timeAxis: {source: recordedTimeRows === rowCount ? 'RECORDED_TIME_VALIDATED'
      : recordedTimeRows === 0 ? 'INTERNAL_SAMPLE_INDEX_DERIVED' : 'MIXED_RECORDED_AND_DERIVED',
      recordedTimeRows, missingTimeRows, derivation: 'time_seconds = internal_sample_index / measured internal sample rate'},
    contactFlags: {
      activeBeforeRows, activeAfterRows, activeUnionRows,
      activeBeforeSampleBounds: firstBeforeSample == null ? null : [firstBeforeSample, lastBeforeSample],
      activeAfterSampleBounds: firstAfterSample == null ? null : [firstAfterSample, lastAfterSample],
      activeUnionSampleBounds: firstActiveSample == null ? null : [firstActiveSample, lastActiveSample],
      activeBeforeDurationSeconds: firstBeforeSample == null ? 0
        : (lastBeforeSample - firstBeforeSample + impulseCadenceFrames) / actualInternalRate,
      activeAfterDurationSeconds: firstAfterSample == null ? 0
        : (lastAfterSample - firstAfterSample + impulseCadenceFrames) / actualInternalRate,
      observedUnionDurationSeconds: activeUnionRows ? sampledDuration(activeUnionRows) : 0,
      beforeToAfterSampleDeltaSeconds: firstBeforeSample == null || firstAfterSample == null ? null
        : (firstAfterSample - lastBeforeSample) / actualInternalRate,
      beforeAfterGapSeconds: firstBeforeSample == null || firstAfterSample == null ? null
        : Math.max(0, firstAfterSample - lastBeforeSample - impulseCadenceFrames) / actualInternalRate,
      beforeAfterOverlapSeconds: firstBeforeSample == null || firstAfterSample == null ? null
        : Math.max(0, lastBeforeSample - firstAfterSample) / actualInternalRate,
      timeResolutionSeconds: medianCadence == null ? null : medianCadence / actualInternalRate,
      interpretation: 'CSV flag support at recorded sample cadence; transition times are uncertain within one cadence interval',
    },
    nonzeroForceRows: forceRows, actualInternalRate,
    force: {peakPositive: forcePeakPositive, peakNegative: forcePeakNegative, peakAbsolute: forcePeakAbsolute,
      signedImpulse: signedForceSum * impulseCadenceFrames / actualInternalRate,
      absoluteImpulse: absoluteForceSum * impulseCadenceFrames / actualInternalRate,
      impulseCadenceFrames,
      units: 'sampled force values weighted by median CSV sample cadence and divided by internal sample rate'},
    observedNonzeroForceDurationSeconds: firstForceSample == null ? null
      : (lastForceSample - firstForceSample + impulseCadenceFrames) / actualInternalRate,
    nonzeroForceDurationUncertaintySeconds: medianCadence == null ? null : medianCadence / actualInternalRate,
    nonzeroForceSampleBounds: firstForceSample == null ? null : [firstForceSample, lastForceSample],
  };
}

async function verifyFile(file, record, label) {
  if (!fs.existsSync(file)) throw new Error(`ANALYSIS_FILE_MISSING:${label}`);
  if (fs.realpathSync(file) !== path.resolve(file)) throw new Error(`ANALYSIS_FILE_PATH_NON_CANONICAL:${label}`);
  if (!record || !Number.isInteger(record.bytes) || !/^[0-9a-f]{64}$/.test(record.sha256 ?? ''))
    throw new Error(`ANALYSIS_FILE_RECORD_INVALID:${label}`);
  const stat = fs.statSync(file), hash = await sha256File(file);
  if (stat.size !== record.bytes || hash !== record.sha256) throw new Error(`ANALYSIS_FILE_HASH_MISMATCH:${label}`);
  return {bytes: stat.size, sha256: hash};
}

function isPathWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function validateManifestProvenance(manifest) {
  if (manifest.schemaVersion !== 1 || manifest.contract !== APPROVED_CAPTURE.contract)
    throw new Error('CAPTURE_CONTRACT_OR_SCHEMA_MISMATCH');
  if (manifest.source?.head !== APPROVED_CAPTURE.sourceHead || manifest.runner?.head !== APPROVED_CAPTURE.sourceHead
      || manifest.runner?.sha256 !== APPROVED_CAPTURE.runnerSha256
      || manifest.runner?.path !== 'wasm/plugins/dsp/super-synth/test/tools/capture-issue7-brightness-attribution-v1.cjs')
    throw new Error('CAPTURE_RUNNER_PROVENANCE_MISMATCH');
  if (manifest.source?.productPin !== APPROVED_CAPTURE.productPin
      || !Array.isArray(manifest.source?.productInputDrift) || manifest.source.productInputDrift.length !== 0)
    throw new Error('CAPTURE_PRODUCT_INPUT_PIN_MISMATCH');
  if (manifest.source?.builds?.production?.wasmSha256 !== APPROVED_CAPTURE.productionWasmSha256
      || manifest.source?.builds?.capture?.wasmSha256 !== APPROVED_CAPTURE.captureWasmSha256
      || manifest.source?.builds?.toolchain?.sha256 !== APPROVED_CAPTURE.toolchainSha256)
    throw new Error('CAPTURE_BUILD_IDENTITY_MISMATCH');
  const settings = manifest.settings, matrix = manifest.matrix;
  if (matrix?.caseSet !== 'review30' || matrix?.caseCount !== 30
      || matrix?.order !== 'pitch-major,velocity-minor,C4-last;production-before-capture'
      || settings?.hostSampleRate !== SAMPLE_RATE || settings?.internalRateExpected !== 96000
      || settings?.maxBlockFrames !== 128 || settings?.totalHostFrames !== 76800
      || settings?.resetSeed !== '0x7f4a7c15'
      || settings?.exactPcmParity !== 'raw-float32-stereo-payload-bitwise'
      || manifest.execution?.max !== 60)
    throw new Error('CAPTURE_MATRIX_OR_SETTINGS_MISMATCH');
  if (manifest.preflight?.status !== 'PASS' || manifest.source?.checks?.production?.guardTelemetry !== 'NOT_AVAILABLE'
      || manifest.source?.checks?.capture?.captureExports !== 'ALL_REQUIRED'
      || manifest.source?.checks?.capture?.guardTelemetry !== 'AVAILABLE')
    throw new Error('CAPTURE_PREFLIGHT_PROVENANCE_MISMATCH');
  const counts = manifest.execution;
  if (![counts.started, counts.completed, counts.pairedComplete].every(Number.isInteger)
      || counts.started < 0 || counts.started > 60 || counts.completed < 0 || counts.completed > counts.started
      || counts.pairedComplete < 0 || counts.pairedComplete > 30)
    throw new Error('CAPTURE_EXECUTION_COUNTS_INVALID');
  return true;
}

function selectAnalyzablePairs(manifest, allowPartial = false) {
  validateManifestProvenance(manifest);
  const matrix = runner.buildCaseMatrix();
  runner.validateCaseMatrix(matrix);
  if (!Array.isArray(manifest.cases)) throw new Error('CAPTURE_CASE_LIST_MISSING');
  if (manifest.cases.length > matrix.length) throw new Error('CAPTURE_CASE_LIST_TOO_LONG');
  const indexById = new Map(matrix.map((item, index) => [item.id, index]));
  const seen = new Set(), valid = [], excluded = [];
  let lastIndex = -1;
  for (const entry of manifest.cases) {
    const expectedIndex = indexById.get(entry?.id);
    if (expectedIndex == null) throw new Error(`CAPTURE_CASE_ID_UNKNOWN:${entry?.id}`);
    if (seen.has(entry.id)) throw new Error(`CAPTURE_CASE_ID_DUPLICATE:${entry.id}`);
    if (expectedIndex <= lastIndex) throw new Error(`CAPTURE_CASE_ORDER_INVALID:${entry.id}`);
    seen.add(entry.id); lastIndex = expectedIndex;
    if (JSON.stringify(entry.input) !== JSON.stringify(matrix[expectedIndex]))
      throw new Error(`CAPTURE_CASE_INPUT_MISMATCH:${entry.id}`);
    const production = entry.executions?.production, captureExecution = entry.executions?.capture;
    const pairValid = entry.status === 'COMPLETE' && entry.parity?.status === 'PASS'
      && production?.status === 'COMPLETE' && captureExecution?.status === 'COMPLETE'
      && production.result && captureExecution.result;
    if (pairValid) valid.push(entry);
    else excluded.push({id: entry.id, caseStatus: entry.status ?? null,
      parityStatus: entry.parity?.status ?? null,
      productionStatus: production?.status ?? null, captureStatus: captureExecution?.status ?? null});
  }
  const validIds = new Set(valid.map(item => item.id)), recordedIds = new Set(seen);
  const missingCaseIds = matrix.map(item => item.id).filter(id => !recordedIds.has(id));
  const nonAnalyzableCaseIds = matrix.map(item => item.id).filter(id => !validIds.has(id));
  const countMatches = valid.length === manifest.execution.pairedComplete;
  if (!countMatches) throw new Error('CAPTURE_PAIRED_COUNT_DOES_NOT_MATCH_VALID_PAIRS');
  if (valid.length * 2 > manifest.execution.completed || valid.length * 2 > manifest.execution.started)
    throw new Error('CAPTURE_VALID_PAIR_EXECUTION_COUNT_INCONSISTENT');
  const fullComplete = manifest.status === 'COMPLETE' && valid.length === 30
    && manifest.cases.length === 30 && manifest.execution.started === 60
    && manifest.execution.completed === 60 && manifest.execution.pairedComplete === 30;
  if (manifest.status === 'COMPLETE' && !fullComplete) throw new Error('CAPTURE_COMPLETE_MANIFEST_INCONSISTENT');
  if (!fullComplete && !allowPartial) throw new Error('ANALYZER_PARTIAL_EVIDENCE_REQUIRES_FLAG');
  if (!fullComplete && manifest.status !== 'BLOCKED') throw new Error('ANALYZER_PARTIAL_STATUS_NOT_ALLOWED');
  if (!valid.length) throw new Error('ANALYZER_NO_COMPLETED_PARITY_VALID_PAIRS');
  return {valid, excluded, missingCaseIds, nonAnalyzableCaseIds, partial: !fullComplete};
}

async function readVerifiedWav(file, record, expected, label) {
  await verifyFile(file, record, label);
  const wav = capture.readFloatWav(fs.readFileSync(file));
  for (const [key, value] of Object.entries(expected)) {
    const actual = key === 'channels' ? wav.channels.length : wav[key];
    if (actual !== value || record[key] !== value)
      throw new Error(`ANALYSIS_WAV_SHAPE_MISMATCH:${label}:${key}`);
  }
  if (record.frames !== wav.frames || record.channels !== wav.channels.length)
    throw new Error(`ANALYSIS_WAV_METADATA_MISMATCH:${label}`);
  return wav;
}

async function analyzeC4(cases, artifactRoot) {
  const selected = C4_VELOCITIES.map(velocity => cases.find(item =>
    item.input.pitchMidi === 60 && item.input.velocityNormalized === velocity));
  const missing = C4_VELOCITIES.filter((_, index) => !selected[index]);
  if (missing.length) return {status: 'NOT_EVALUATED_MISSING_CASES', missingVelocities: missing,
    evidenceSupportedMechanismOrInconclusive: 'INCONCLUSIVE'};
  const prepared = [];
  for (const entry of selected) {
    const caseSpec = entry.input, captureResult = entry.executions.capture.result;
    const base = path.join(artifactRoot, 'cases', caseSpec.id, 'capture');
    const loadTap = async name => {
      const spec = capture.TAP_SPECS.find(item => item.name === name);
      if (!spec) throw new Error(`ANALYZER_TAP_SPEC_MISSING:${name}`);
      const expectedFrames = spec.host ? captureResult.hostFrames : captureResult.internalFrames;
      return readVerifiedWav(path.join(base, spec.file), captureResult.files?.[name],
        {sampleRate: spec.sampleRate, channels: spec.channels, frames: expectedFrames}, `${caseSpec.id}:${name}`);
    };
    const wavs = {};
    for (const name of ['hammer_force', ...C4_ATTACK_TAPS]) wavs[name] = await loadTap(name);
    const finalWav = await loadTap('final');
    const supportSpan = signal => {
      let first = -1, last = -1;
      for (let index = 0; index < signal.length; index++) if (signal[index] !== 0) {
        first = first < 0 ? index : first; last = index;
      }
      return first < 0 ? 0 : last - first + 1;
    };
    const hammerSpanSamples = supportSpan(wavs.hammer_force.channels[0]);
    const bridgeForceSpanSamples = supportSpan(wavs.bridge_force.channels[0]);
    prepared.push({entry, caseSpec, captureResult, base, wavs, finalWav,
      hammerSpanSamples, bridgeForceSpanSamples});
  }
  const commonForceSupportFftSize = nextPowerOfTwo(Math.max(...prepared.flatMap(item =>
    [item.hammerSpanSamples, item.bridgeForceSpanSamples])) * 2);
  const velocityResults = [];
  for (const item of prepared) {
    const {caseSpec, captureResult, base, wavs, finalWav} = item;
    const readback = captureResult.readback;
    const actualRate = captureResult.internalFrames / (captureResult.hostFrames / SAMPLE_RATE);
    await verifyFile(path.join(base, 'contact.csv'), captureResult.contact, `${caseSpec.id}:contact`);
    const contact = await readContactSummary(path.join(base, 'contact.csv'), actualRate);
    if (contact.rows !== captureResult.contact?.rows) throw new Error(`ANALYSIS_CONTACT_ROW_COUNT_MISMATCH:${caseSpec.id}`);
    const hammerPulse = analyzePulseAlignedForce(wavs.hammer_force.channels[0], wavs.hammer_force.sampleRate, commonForceSupportFftSize);
    const bridgeForceFullSupport = analyzePulseAlignedForce(wavs.bridge_force.channels[0], wavs.bridge_force.sampleRate, commonForceSupportFftSize);
    const spectra = {};
    for (const name of C4_ATTACK_TAPS) {
      const wav = wavs[name], windows = [];
      for (const [start, end] of ATTACK_WINDOWS_SECONDS) {
        const track = analyzeSpectrum(channelMix(wav), wav.sampleRate, start, end, midiToHz(60));
        windows.push({windowSeconds: [start, end], sampleRate: wav.sampleRate,
          normalizedSpectrum: normalizedBandSpectrum(track, midiToHz(60), {includeHarmonicRatios: name !== 'bridge_force'})});
      }
      spectra[name] = {tap: name, sampleRate: wav.sampleRate, channels: wav.channels.length, windows};
    }
    const lastActiveFlagSample = contact.contactFlags.activeUnionSampleBounds?.[1] ?? null;
    velocityResults.push({
      case: {id: caseSpec.id, pitchMidi: caseSpec.pitchMidi, velocityNormalized: caseSpec.velocityNormalized},
      readback, outputFrames: finalWav.frames,
      actualRate: {hostRate: SAMPLE_RATE, internalRate: actualRate, internalFrames: captureResult.internalFrames,
        oversampleFactor: captureResult.oversampleFactor},
      normalizedDerivativeRms: Object.fromEntries([[0, 0.16], ...ATTACK_WINDOWS_SECONDS].map(([start, end]) =>
        [`${Math.round(start * 1000)}-${Math.round(end * 1000)}ms`, normalizedDerivativeRms(finalWav.channels[0], start, end, finalWav.sampleRate)])),
      contact: {...contact, hammerForceWave: hammerPulse,
        hammerForceVsLastContactFlagSeparationSeconds: hammerPulse.valid && lastActiveFlagSample != null
          ? (hammerPulse.endSampleExclusive - 1 - lastActiveFlagSample) / actualRate : null},
      bridgeForceFullSupport,
      normalizedSpectra: spectra,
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
  for (const tapName of C4_ATTACK_TAPS) {
    const getMetric = (item, name) => item.normalizedSpectra[tapName].windows.map(window => window.normalizedSpectrum[name]);
    const softFractions = getMetric(soft, 'highFrequencyPowerFraction2To8kHz');
    const mediumFractions = getMetric(medium, 'highFrequencyPowerFraction2To8kHz');
    const hardFractions = getMetric(hard, 'highFrequencyPowerFraction2To8kHz');
    const softCentroids = getMetric(soft, 'spectralCentroid0To8kHzHz');
    const mediumCentroids = getMetric(medium, 'spectralCentroid0To8kHzHz');
    const hardCentroids = getMetric(hard, 'spectralCentroid0To8kHzHz');
    tapContrast[tapName] = {
      tap: tapName,
      highFrequencyFraction2To8kHz: ATTACK_WINDOWS_SECONDS.map(([start, end], index) => ({
        windowSeconds: [start, end], soft: softFractions[index], medium: mediumFractions[index], hard: hardFractions[index],
        hardMinusSoft: Number.isFinite(hardFractions[index]) && Number.isFinite(softFractions[index])
          ? hardFractions[index] - softFractions[index] : null,
        mediumMinusSoft: Number.isFinite(mediumFractions[index]) && Number.isFinite(softFractions[index])
          ? mediumFractions[index] - softFractions[index] : null,
        hardMinusMedium: Number.isFinite(hardFractions[index]) && Number.isFinite(mediumFractions[index])
          ? hardFractions[index] - mediumFractions[index] : null,
        validity: Number.isFinite(hardFractions[index]) && Number.isFinite(softFractions[index]) ? 'VALID' : 'INCONCLUSIVE',
      })),
      spectralCentroid0To8kHzHz: ATTACK_WINDOWS_SECONDS.map(([start, end], index) => ({
        windowSeconds: [start, end], soft: softCentroids[index], medium: mediumCentroids[index], hard: hardCentroids[index],
        hardMinusSoft: Number.isFinite(hardCentroids[index]) && Number.isFinite(softCentroids[index])
          ? hardCentroids[index] - softCentroids[index] : null,
        mediumMinusSoft: Number.isFinite(mediumCentroids[index]) && Number.isFinite(softCentroids[index])
          ? mediumCentroids[index] - softCentroids[index] : null,
        hardMinusMedium: Number.isFinite(hardCentroids[index]) && Number.isFinite(mediumCentroids[index])
          ? hardCentroids[index] - mediumCentroids[index] : null,
        validity: Number.isFinite(hardCentroids[index]) && Number.isFinite(softCentroids[index]) ? 'VALID' : 'INCONCLUSIVE',
      })),
      comparability: 'normalized within this tap; raw units are not compared across taps',
    };
  }
  const pulseContrast = Object.fromEntries(['hammerForceWave', 'bridgeForceFullSupport'].map(name => [name,
    Object.fromEntries(['contactForcePeakPositive', 'contactForcePeakNegative', 'contactForcePeakAbsolute',
      'nonzeroSupportDurationSeconds', 'signedImpulse',
      'absoluteImpulse', 'shapeNormalizedSpectrum.spectralCentroid0To8kHzHz',
      'shapeNormalizedSpectrum.highFrequencyPowerFraction2To8kHz'].map(field => {
      const get = item => field.split('.').reduce((value, key) => value?.[key],
        name === 'hammerForceWave' ? item.contact?.hammerForceWave : item.bridgeForceFullSupport);
      const s = get(soft), m = get(medium), h = get(hard);
      return [field, {soft: s ?? null, medium: m ?? null, hard: h ?? null,
        hardMinusSoft: Number.isFinite(h) && Number.isFinite(s) ? h - s : null,
        hardOverSoft: Number.isFinite(h) && Math.abs(s) > 1e-15 ? h / s : null}];
    }))]));
  const ratioPass = brightnessRatio > 1.25;
  const forceContrast = tapContrast.bridge_force.highFrequencyFraction2To8kHz[1].hardMinusSoft;
  const transverseContrast = tapContrast.transverse.highFrequencyFraction2To8kHz[1].hardMinusSoft;
  const finalContrast = tapContrast.final.highFrequencyFraction2To8kHz[1].hardMinusSoft;
  const hammerPulseContrast = pulseContrast.hammerForceWave['shapeNormalizedSpectrum.highFrequencyPowerFraction2To8kHz'].hardMinusSoft;
  const stageContrasts = [forceContrast, transverseContrast,
    tapContrast.bridge_radiated.highFrequencyFraction2To8kHz[1].hardMinusSoft,
    tapContrast.dry_mix.highFrequencyFraction2To8kHz[1].hardMinusSoft,
    tapContrast.voice_pre_filter.highFrequencyFraction2To8kHz[1].hardMinusSoft,
    tapContrast.voice_post_filter.highFrequencyFraction2To8kHz[1].hardMinusSoft,
    tapContrast.board_pre_radiation.highFrequencyFraction2To8kHz[1].hardMinusSoft,
    tapContrast.board_post_radiation.highFrequencyFraction2To8kHz[1].hardMinusSoft, finalContrast];
  const allStageContrastsValid = stageContrasts.every(Number.isFinite);
  const codeLevelHypothesis = Number.isFinite(hammerPulseContrast) && hammerPulseContrast > 0
      && allStageContrastsValid && stageContrasts.every(value => value > 0) && !ratioPass
    ? 'Code-level hypothesis for review: inspect engine-9 bridge velocity shaping in plugin.c bridge_diff_gain (radiation_diff_velocity2 versus radiation_diff_key_velocity3). C4 hard velocity raises hammer-pulse and every downstream 30-80ms 2-8kHz fraction, yet final fraction is only 0.001143 and the unchanged normalized derivative-RMS ratio is 1.062018 versus 1.25; this may be too little upper-band gain for the gate, not a proven cause.'
    : Number.isFinite(hammerPulseContrast) && hammerPulseContrast > 0
      && Number.isFinite(forceContrast) && forceContrast <= 0
      ? 'Code-level hypothesis for review: inspect the engine-9 hammer-to-string contact/coupling path because the retained hammer-force pulse gains 2-8kHz share with velocity while the downstream bridge-force attack-window contrast does not; this is not a confirmed cause.'
      : Number.isFinite(hammerPulseContrast) && hammerPulseContrast <= 0
        ? 'Code-level hypothesis for review: inspect engine-9 velocity-to-hammer excitation shaping because the retained hard-velocity hammer-force pulse does not increase normalized 2-8kHz content; this is not a confirmed cause.'
        : 'Code-level blocker: the retained force or stage spectra lack valid shape-normalized coverage for one 30-80ms localization; no causal stage can be assigned from this evidence.';
  return {
    status: 'ANALYZED',
    metric: {name: 'left normalized derivative-RMS ratio, hard over soft', startSeconds: 0, endSeconds: 0.16,
      ratio: brightnessRatio, threshold: 1.25, status: ratioPass ? 'PASS_METRIC_ONLY' : 'FAIL_METRIC_ONLY'},
    matchedAttackWindows: attackContrasts,
    commonForceSupportFftSize, forceSupportShapeContrast: pulseContrast,
    forceSupportPolicy: 'hammer_force uses its complete short support; bridge_force uses its complete nonzero trace support, which may span nearly the full render; one shared FFT grid and no taper are used.',
    tapByTapHighFrequencyContrast: tapContrast,
    cases: velocityResults,
    stagewiseCausalAttribution: 'INCONCLUSIVE; normalized spectral contrast identifies where velocity differences are present but does not establish transfer gain or causal ownership.',
    evidenceSupportedMechanismOrInconclusive: 'INCONCLUSIVE', codeLevelHypothesis,
    note: 'Force traces are model units, not calibrated SI force. The brightness ratio and within-tap spectral contrasts are diagnostic evidence, not causal proof or product acceptance.'
  };
}

function findPitchMechanism(targetPitch, group, neighbors) {
  const center = group.filter(item => item.case.pitchMidi === targetPitch);
  const motionEvidence = [], stationaryPairEvidence = [], tapCoverage = [], estimatorComparisons = [];
  let coherentMotion = false, stationarySameHarmonicExchange = false, estimatorOnly = false;
  for (const item of center) {
    const finalTap = item.independentSpectra.taps.final;
    const movingModes = [];
    for (const tapName of PITCH_TAPS) {
      const tap = item.independentSpectra.taps[tapName];
      const modes = Object.values(tap.modeTracks).flat().filter(mode => mode.harmonic <= 5);
      const moving = modes.filter(mode => mode.frequencyModels.status === 'MOVING_FREQUENCY_SUPPORTED');
      const stationary = modes.filter(mode => mode.frequencyModels.status === 'STATIONARY_FREQUENCY_SUPPORTED');
      tapCoverage.push({velocityNormalized: item.case.velocityNormalized, tap: tapName,
        sampleRate: tap.sampleRate, fullHeldWindowSeconds: tap.fullWindowSeconds,
        nominalResolutionHz: tap.fullWindow.nominalResolutionHz ?? null,
        hannMainLobeApproxHz: tap.fullWindow.hannMainLobeApproxHz ?? null,
        exactEstimatorWindowCount: tap.estimatorWindowSpectra.length,
        ambiguousSlidingWindowCount: tap.slidingWindows.filter(window =>
          Object.values(window.harmonics).some(harmonic => harmonic.status === 'AMBIGUOUS_UNRESOLVED')).length,
        trackedResolvedModeCountH1ToH5: modes.length, movingModelCount: moving.length,
        stationaryModelCount: stationary.length});
      if (tapName === 'final') movingModes.push(...moving);
    }
    const coherentSet = [];
    for (const mode of movingModes) {
      const peers = movingModes.filter(other => other.harmonic !== mode.harmonic);
      const peerResiduals = peers.map(other => {
        const aligned = alignByWindowTime(mode.observations, other.observations);
        const normalizedDifferences = aligned.matches.map(match => {
          const leftCents = 1200 * Math.log2(match.left.frequencyHz / (midiToHz(targetPitch) * mode.harmonic));
          const rightCents = 1200 * Math.log2(match.right.frequencyHz / (midiToHz(targetPitch) * other.harmonic));
          const leftSigmaCents = 1200 / Math.LN2 * (match.left.uncertaintyHz / match.left.frequencyHz);
          const rightSigmaCents = 1200 / Math.LN2 * (match.right.uncertaintyHz / match.right.frequencyHz);
          return (leftCents - rightCents) / Math.max(1e-9, Math.hypot(leftSigmaCents, rightSigmaCents));
        });
        const rmsNormalizedFrequencyDifference = normalizedDifferences.length
          ? Math.sqrt(normalizedDifferences.reduce((sum, value) => sum + value * value, 0) / normalizedDifferences.length) : null;
        return {harmonic: other.harmonic, matchedWindowCount: aligned.matches.length,
          unmatchedModeWindows: aligned.leftOnly.length + aligned.rightOnly.length,
          rmsNormalizedFrequencyDifference,
          uncertaintyBasis: 'per-window peak heuristic propagated to cents; native-resolution half-bin floor retained'};
      });
      if (peerResiduals.filter(row => row.rmsNormalizedFrequencyDifference != null
          && row.rmsNormalizedFrequencyDifference <= 1.5 && row.matchedWindowCount >= 8).length >= 2)
        coherentSet.push({harmonic: mode.harmonic, modeId: mode.id,
          frequencyModels: mode.frequencyModels, peerResiduals});
    }
    if (coherentSet.length >= 3) {
      coherentMotion = true;
      motionEvidence.push({velocityNormalized: item.case.velocityNormalized, modes: coherentSet});
    }
    const pairs = finalTap.sameHarmonicPeakDynamics.candidatePairs ?? [];
    for (const pair of pairs) {
      if (pair.leftFrequencyModel === 'STATIONARY_FREQUENCY_SUPPORTED'
          && pair.rightFrequencyModel === 'STATIONARY_FREQUENCY_SUPPORTED') {
        stationarySameHarmonicExchange = true;
        stationaryPairEvidence.push({velocityNormalized: item.case.velocityNormalized, ...pair});
      }
    }
    const estimatorBad = !item.estimator.measurementValid || item.estimator.result !== 'PASS';
    const stableModes = Object.values(finalTap.modeTracks).flat().filter(mode =>
      mode.frequencyModels.status === 'STATIONARY_FREQUENCY_SUPPORTED' && mode.coverageFraction >= 0.8);
    const stableH1 = stableModes.some(mode => mode.harmonic === 1
      && Math.abs(1200 * Math.log2(mode.observations[0].frequencyHz / midiToHz(targetPitch))) <= 15);
    const stableOtherHarmonics = new Set(stableModes.filter(mode => mode.harmonic >= 2).map(mode => mode.harmonic));
    estimatorComparisons.push({velocityNormalized: item.case.velocityNormalized,
      estimatorResult: item.estimator.result, estimatorBad, stableResolvedH1: stableH1,
      stationaryOtherHarmonicCount: stableOtherHarmonics.size,
      exactEstimatorWindows: item.estimator.actualWindows.map(window => ({startMs: window.startMs,
        endMs: window.endMs, pitchErrorCents: window.pitchErrorCents, estimatedF0Hz: window.estimatedF0Hz}))});
    if (estimatorBad && stableH1 && stableOtherHarmonics.size >= 3) estimatorOnly = true;
  }
  const neighborRows = neighbors.map(item => ({pitchMidi: item.case.pitchMidi,
    velocityNormalized: item.case.velocityNormalized, estimatedF0Hz: item.estimator.estimatedF0Hz,
    pitchErrorCents: item.estimator.pitchErrorCents, result: item.estimator.result}));
  const classification = coherentMotion ? 'coherent moving-frequency tracks supported by held-out fits'
    : stationarySameHarmonicExchange ? 'stationary same-harmonic candidate amplitudes exchange rank; beating and unison identity are not inferred'
      : estimatorOnly ? 'estimator-only discrepancy supported by resolved stationary harmonic tracks'
        : 'INCONCLUSIVE';
  const reason = classification === 'INCONCLUSIVE'
    ? 'resolved mode tracks do not pass the bounded held-out moving/stationary model rules across independent taps; the measured evidence cannot separate true drift from candidate-switch/estimator effects'
    : classification;
  return {pitchMidi: targetPitch, classification, evidence: {reason, motionEvidence,
    sameHarmonicStationaryAmplitudeExchange: stationaryPairEvidence, tapCoverage, estimatorComparisons,
    centerEstimator: center.map(item => ({velocityNormalized: item.case.velocityNormalized,
      estimatedF0Hz: item.estimator.estimatedF0Hz, pitchErrorCents: item.estimator.pitchErrorCents,
      result: item.estimator.result, confidence: item.estimator.confidence,
      actualWindows: item.estimator.actualWindows})),
    neighborControls: neighborRows,
    resolutionPolicy: 'candidate pairs closer than the Hann main-lobe approximation (4/window duration) are AMBIGUOUS_UNRESOLVED; mode fitting requires contiguous resolved windows, preserves timestamps, and withholds classification without held-out support; uncertainty remains a heuristic, not a confidence interval'},
  confidence: classification === 'INCONCLUSIVE' ? 'INCONCLUSIVE' : 'EVIDENCE_SUPPORTED_WITH_DECLARED_LIMITS'};
}

async function analyzeManifest(inputFile, outputFile, {allowPartial = false} = {}) {
  const input = path.resolve(inputFile), output = runner.validatePrivateTmpPath(outputFile);
  if (input === output) throw new Error('INPUT_AND_OUTPUT_MUST_DIFFER');
  if (!fs.existsSync(input) || !fs.statSync(input).isFile()) throw new Error('INPUT_MANIFEST_MISSING');
  if (fs.realpathSync(input) !== input) throw new Error('INPUT_MANIFEST_PATH_NON_CANONICAL');
  runner.validatePrivateTmpPath(input);
  if (fs.existsSync(output)) throw new Error('ANALYSIS_OUTPUT_ALREADY_EXISTS');
  const manifest = JSON.parse(fs.readFileSync(input, 'utf8'));
  const selection = selectAnalyzablePairs(manifest, allowPartial);
  const artifactRoot = path.resolve(manifest.artifactRoot ?? '');
  const expectedArtifactRoot = `${input}.artifacts`;
  if (artifactRoot !== expectedArtifactRoot || !fs.existsSync(artifactRoot)
      || !fs.statSync(artifactRoot).isDirectory() || fs.realpathSync(artifactRoot) !== artifactRoot
      || !isPathWithin(fs.realpathSync('/private/tmp'), artifactRoot))
    throw new Error('CAPTURE_ARTIFACT_ROOT_NON_CANONICAL_OR_UNEXPECTED');
  const matrix = runner.buildCaseMatrix();
  const caseAnalyses = [];
  for (const entry of selection.valid) {
    const caseSpec = entry.input, production = entry.executions.production.result;
    const diagnostic = entry.executions.capture.result;
    const productionPath = path.join(artifactRoot, 'cases', caseSpec.id, 'production', 'final.wav');
    const productionWav = await readVerifiedWav(productionPath, production.wav,
      {sampleRate: SAMPLE_RATE, channels: 2, frames: caseSpec.heldFrames}, `${caseSpec.id}:production-final`);
    const capturePath = path.join(artifactRoot, 'cases', caseSpec.id, 'capture');
    const tapWavs = {};
    for (const tap of capture.TAP_SPECS) {
      const expectedFrames = tap.host ? diagnostic.hostFrames : diagnostic.internalFrames;
      tapWavs[tap.name] = await readVerifiedWav(path.join(capturePath, tap.file), diagnostic.files?.[tap.name],
        {sampleRate: tap.sampleRate, channels: tap.channels, frames: expectedFrames}, `${caseSpec.id}:${tap.name}`);
    }
    const contactPath = path.join(capturePath, 'contact.csv');
    await verifyFile(contactPath, diagnostic.contact, `${caseSpec.id}:contact`);
    if (!Number.isInteger(diagnostic.contact?.rows) || diagnostic.contact.rows < 1
        || diagnostic.contact.rows > diagnostic.internalFrames)
      throw new Error(`ANALYSIS_CONTACT_MANIFEST_ROW_COUNT_MISMATCH:${caseSpec.id}`);
    const productionPayload = runner.wavPayload(productionPath).payload;
    const capturePayload = runner.wavPayload(path.join(capturePath, 'final.wav')).payload;
    if (!runner.float32BitwiseEqual(productionPayload, capturePayload))
      throw new Error(`ANALYZER_PCM_PARITY_MISMATCH:${caseSpec.id}`);
    caseAnalyses.push(analyzeCasePitch(caseSpec, productionWav, tapWavs));
  }
  const caseByKey = new Map(caseAnalyses.map(item => [`${item.case.pitchMidi}/${item.case.velocityInput}`, item]));
  const requestedCaseByKey = new Map(matrix.map(item => [`${item.pitchMidi}/${item.velocityInput}`, item]));
  const groupFindings = [];
  for (const targetPitch of TARGET_PITCHES) for (const velocity of VELOCITIES) {
    const center = caseByKey.get(`${targetPitch}/${velocity}`), expectedCenter = requestedCaseByKey.get(`${targetPitch}/${velocity}`);
    if (!center) {
      groupFindings.push({centerPitchMidi: targetPitch, velocityInput: velocity,
        status: 'NOT_EVALUATED_MISSING_CENTER_CASE', missingCaseIds: [expectedCenter.id]});
      continue;
    }
    const centerHz = center.estimator.estimatedF0Hz;
    const neighborComparisons = [targetPitch - 1, targetPitch + 1].map(pitch => {
      const neighbor = caseByKey.get(`${pitch}/${velocity}`), expected = requestedCaseByKey.get(`${pitch}/${velocity}`);
      if (!neighbor) return {pitchMidi: pitch, status: 'NOT_EVALUATED_MISSING_NEIGHBOR_CASE', missingCaseId: expected.id};
      return {pitchMidi: pitch, status: 'ANALYZED', estimatedF0Hz: neighbor.estimator.estimatedF0Hz,
        measuredStepCents: Number.isFinite(centerHz) && Number.isFinite(neighbor.estimator.estimatedF0Hz)
          ? 1200 * Math.log2(centerHz / neighbor.estimator.estimatedF0Hz) : null,
        expectedMagnitudeCents: 100, estimatorResult: neighbor.estimator.result,
        sameHarmonicClosestFrequencyTracks: comparePartialTracks(center, neighbor, 'final'),
        transverseControl: comparePartialTracks(center, neighbor, 'transverse'),
        bridgeRadiatedControl: comparePartialTracks(center, neighbor, 'bridge_radiated')};
    });
    groupFindings.push({centerPitchMidi: targetPitch, velocityInput: velocity, status: 'ANALYZED',
      estimator: {estimatedF0Hz: centerHz, pitchErrorCents: center.estimator.pitchErrorCents,
        fittedB: center.estimator.fittedB, confidence: center.estimator.confidence,
        result: center.estimator.result, windows: center.estimator.actualWindows},
      neighborComparisons,
      spectralResolutionByTap: Object.fromEntries(PITCH_TAPS.map(name => [name,
        center.independentSpectra.taps[name].fullWindow.nominalResolutionHz ?? null])),
      exactEstimatorWindowsByTap: Object.fromEntries(PITCH_TAPS.map(name => [name,
        center.independentSpectra.taps[name].estimatorWindowSpectra.map(window => ({
          windowSeconds: window.windowSeconds, valid: window.valid,
          harmonicStates: Object.fromEntries(Object.entries(window.harmonics ?? {}).map(([harmonic, item]) =>
            [harmonic, {state: item.status, resolvedFrequenciesHz: (item.peaks ?? []).filter(peak => peak.accepted).map(peak => peak.frequencyHz),
              ambiguousCandidateCount: (item.peaks ?? []).filter(peak => peak.criterionAccepted && !peak.accepted).length}]))})),
      ]))});
  }
  const pitchMechanisms = TARGET_PITCHES.map(target => {
    const center = caseAnalyses.filter(item => item.case.pitchMidi === target);
    const neighbors = caseAnalyses.filter(item => item.case.pitchMidi === target - 1 || item.case.pitchMidi === target + 1);
    return findPitchMechanism(target, center, neighbors);
  });
  const c4 = await analyzeC4(selection.valid, artifactRoot);
  const classifiedPitchFindings = pitchMechanisms.filter(item => item.classification !== 'INCONCLUSIVE').length;
  const concreteHypothesis = c4.codeLevelHypothesis
    ?? pitchMechanisms.find(item => item.classification !== 'INCONCLUSIVE')?.classification
    ?? 'Code-level blocker: current retained windows do not contain a sufficiently resolved, contiguous same-harmonic track for a held-out stationary-versus-moving classification; the analyzer must preserve this INCONCLUSIVE state.';
  const result = {
    schemaVersion: ANALYZER_SCHEMA_VERSION,
    contract: manifest.contract,
    sourceHead: manifest.source.head,
    productInputPin: manifest.source.productPin,
    runnerSha256: manifest.runner.sha256,
    captureManifest: {sha256: await sha256File(input), bytes: fs.statSync(input).size,
      startedExecutions: manifest.execution.started, completedExecutions: manifest.execution.completed,
      pairedCases: manifest.execution.pairedComplete,
      exactPcmParity: `${selection.valid.length}/${selection.valid.length} included raw float32 stereo payloads bitwise equal`},
    productionAcceptance: 'NOT CLAIMED',
    thresholds: {brightnessRatio: 1.25, pitchCents: [8, 15, 10],
      pitchEstimatorRevision: pitchEstimator.PITCH_ESTIMATOR_REVISION,
      peakProminenceDb: PEAK_MIN_PROMINENCE_DB, relativePeakFloorDb: PEAK_RELATIVE_FLOOR_DB},
    pitchEstimatorAndNeighbors: {cases: caseAnalyses, comparisons: groupFindings, findings: pitchMechanisms},
    c4VelocityAndTapAttribution: c4,
    coverage: {caseCount: caseAnalyses.length, requestedCaseCount: matrix.length,
      includedPairIds: selection.valid.map(entry => entry.id), excludedPairs: selection.excluded,
      missingCaseIds: selection.missingCaseIds, nonAnalyzableCaseIds: selection.nonAnalyzableCaseIds,
      partialEvidence: selection.partial,
      pitches: PITCHES, velocities: VELOCITIES,
      c4VelocitiesLiteral: C4_VELOCITIES, analyzedPitchTaps: PITCH_TAPS,
      c4SpectralTaps: C4_ATTACK_TAPS,
      missingLaneSeparation: 'Aggregate transverse is not used to infer per-lane trajectories; unresolved close peaks remain unresolved.'},
    terminalDecision: {status: selection.partial ? 'PARTIAL_EVIDENCE_REPORT' : 'COMPLETE_RETAINED_EVIDENCE_REANALYSIS',
      nonInconclusivePitchClassificationCount: classifiedPitchFindings,
      c4Attribution: c4.evidenceSupportedMechanismOrInconclusive,
      codeLevelHypothesisOrBlocker: concreteHypothesis,
      nextAction: 'Use the bounded code-level hypothesis or blocker for review; this report does not authorize additional rendering.'},
    limitations: [
      'No raw reference comparison or product acceptance gate is included.',
      'Candidates within the measured Hann main-lobe separation bound remain explicitly ambiguous and cannot support mode identity.',
      'Damped modal mode tracks and their held-out residuals are diagnostic fits; reported peak uncertainty is heuristic, not a confidence interval.',
      'Spectral ratio changes locate evidence within a tap; they do not establish causal DSP ownership by themselves.',
      'The C4 metric retains the unchanged left-channel normalized derivative-RMS calculation over 0-160ms and the existing 1.25 threshold.',
    ],
  };
  fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, {flag: 'wx', mode: 0o600});
  return result;
}

function parseArgs(argv) {
  const result = {}, flags = new Set();
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--allow-partial') {
      if (flags.has(key)) throw new Error(`ANALYZER_ARGUMENT_INVALID:${key}`);
      flags.add(key); continue;
    }
    if (!['--input', '--output'].includes(key) || result[key]) throw new Error(`ANALYZER_ARGUMENT_INVALID:${key}`);
    result[key] = argv[++index];
    if (!result[key] || result[key].startsWith('--')) throw new Error(`ANALYZER_ARGUMENT_VALUE_MISSING:${key}`);
  }
  if (!result['--input'] || !result['--output']) throw new Error('ANALYZER_INPUT_AND_OUTPUT_REQUIRED');
  return {input: path.resolve(result['--input']), output: path.resolve(result['--output']), allowPartial: flags.has('--allow-partial')};
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  return analyzeManifest(args.input, args.output, {allowPartial: args.allowPartial});
}

if (require.main === module) {
  main().then(result => process.stdout.write(`${JSON.stringify({status: 'COMPLETE', terminalDecision: result.terminalDecision}, null, 2)}\n`))
    .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}

module.exports = {
  analyzeSpectrum, slidingWindows, summarizeTrack, normalizedDerivativeRms, normalizedBandSpectrum,
  readContactSummary, analyzePulseAlignedForce, validateManifestProvenance, selectAnalyzablePairs, readVerifiedWav,
  analyzeCasePitch, alignByWindowTime, trackHarmonicModes, fitBoundedFrequencyModels,
  assessSameHarmonicPeakDynamics, comparePartialTracks, findPitchMechanism, analyzeC4, analyzeManifest, parseArgs, main,
  APPROVED_CAPTURE, ANALYZER_SCHEMA_VERSION,
};
