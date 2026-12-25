'use strict';

const {estimateExpectedPitch, spectrum, peakNearExpected, spectralPeakProminence} = require('./salamander-metrics.cjs');

const MIN_CONFIDENCE_RATIO = 1.03; // diagnostic compatibility only; not a validity gate
const DEFAULT_WINDOW_MS = [20, 550];
const MAX_PARTIALS = 8;
const MAX_ANALYSIS_HZ_RATIO = 0.45;
const MAX_WINDOW_PITCH_SPREAD_CENTS = 8;
const MAX_PARTIAL_F0_SPREAD_CENTS = 8;
const MAX_PARTIAL_FIT_RESIDUAL_CENTS = 12;
const MAX_MEASUREMENT_UNCERTAINTY_CENTS = 8;
const LOCAL_MATCH_RADIUS_CENTS = 32;
const MIN_PEAK_SNR_AMPLITUDE = 3;
const MIN_LOCAL_UNIQUENESS = 1.02;
const PITCH_ESTIMATOR_REVISION = 6;
// Above 3 kHz a fundamental candidate this far below the strongest peak of its band is a sidelobe or residue.
const HIGH_FUNDAMENTAL_MIN_AMPLITUDE_RATIO = 0.1;
const LOW_REGISTER_FFT_SIZE = 65536;
const LOW_REGISTER_START_MS = 20;
const LOW_REGISTER_MAX_DEVIATION_CENTS = 100;
const LOW_REGISTER_AGREEMENT_CENTS = 8;
const LOW_REGISTER_MIN_FUNDAMENTAL_PROMINENCE = 3;

function midiToHz(pitch) {
  return 440 * 2 ** ((pitch - 69) / 12);
}

function nextPowerOfTwo(value) {
  let result = 1;
  while (result < value) result <<= 1;
  return result;
}

function detectOnset(left, right, sampleRate) {
  const block = Math.max(32, Math.floor(sampleRate * 0.002));
  let peak = 0;
  const limit = Math.min(left.length, Math.floor(sampleRate * 0.6));
  for (let i = 0; i < limit; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  if (!(peak > 0)) return 0;
  const threshold = Math.max(peak * 0.015, 1e-6);
  for (let start = 0; start < limit; start += block) {
    const end = Math.min(limit, start + block);
    let energy = 0;
    for (let i = start; i < end; i++) energy += left[i] * left[i] + right[i] * right[i];
    if (Math.sqrt(energy / Math.max(1, 2 * (end - start))) >= threshold) return start;
  }
  return 0;
}

function fft(real, imag) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const angle = -2 * Math.PI / length;
    const wr0 = Math.cos(angle), wi0 = Math.sin(angle);
    for (let base = 0; base < n; base += length) {
      let wr = 1, wi = 0;
      for (let j = 0; j < length / 2; j++) {
        const even = base + j, odd = even + length / 2;
        const tr = wr * real[odd] - wi * imag[odd];
        const ti = wr * imag[odd] + wi * real[odd];
        real[odd] = real[even] - tr;
        imag[odd] = imag[even] - ti;
        real[even] += tr;
        imag[even] += ti;
        const nextWr = wr * wr0 - wi * wi0;
        wi = wr * wi0 + wi * wr0;
        wr = nextWr;
      }
    }
  }
}

function makeSpectrum(left, right, sampleRate, onset, startMs, endMs, expectedHz, paddingFactor = 8) {
  const start = onset + Math.floor(sampleRate * startMs / 1000);
  const end = Math.min(left.length, right.length, onset + Math.floor(sampleRate * endMs / 1000));
  const length = end - start;
  const minimumWindowSeconds = Math.max(0.08, 5 / expectedHz);
  if (length < Math.floor(sampleRate * minimumWindowSeconds)) return null;
  const fftSize = Math.max(32768, nextPowerOfTwo(length * paddingFactor));
  const real = new Float64Array(fftSize), imag = new Float64Array(fftSize);
  let mean = 0;
  for (let i = 0; i < length; i++) mean += (left[start + i] + right[start + i]) * 0.5;
  mean /= length;
  for (let i = 0; i < length; i++) {
    const mono = (left[start + i] + right[start + i]) * 0.5 - mean;
    const hann = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / Math.max(1, length - 1));
    real[i] = mono * hann;
  }
  fft(real, imag);
  const bins = new Float64Array(fftSize / 2 + 1);
  let maximumPower = 0;
  for (let i = 0; i < bins.length; i++) {
    bins[i] = real[i] * real[i] + imag[i] * imag[i];
    if (bins[i] > maximumPower) maximumPower = bins[i];
  }
  return {bins, binHz: sampleRate / fftSize, maximumPower, start, end, fftSize, sampleRate, windowLength: length};
}

function modelFrequency(f0, partial, inharmonicity) {
  return f0 * partial * Math.sqrt(1 + inharmonicity * partial * partial);
}

function interpolatePower(spectrum, frequency) {
  const x = frequency / spectrum.binHz;
  const index = Math.floor(x);
  if (index < 0 || index + 1 >= spectrum.bins.length) return 0;
  const fraction = x - index;
  return spectrum.bins[index] * (1 - fraction) + spectrum.bins[index + 1] * fraction;
}

function peakFrequencyInRange(spectrum, lowHz, highHz) {
  const low = Math.max(1, Math.floor(lowHz / spectrum.binHz));
  const high = Math.min(spectrum.bins.length - 2, Math.ceil(highHz / spectrum.binHz));
  let bestBin = low, bestPower = 0;
  for (let i = low; i <= high; i++) {
    if (spectrum.bins[i] > bestPower) { bestPower = spectrum.bins[i]; bestBin = i; }
  }
  if (!(bestPower > 0)) return {frequency: 0, power: 0};
  const before = Math.log(Math.max(spectrum.bins[bestBin - 1], 1e-300));
  const center = Math.log(Math.max(bestPower, 1e-300));
  const after = Math.log(Math.max(spectrum.bins[bestBin + 1], 1e-300));
  const denominator = before - 2 * center + after;
  const fraction = Math.abs(denominator) > 1e-12
    ? Math.max(-0.5, Math.min(0.5, 0.5 * (before - after) / denominator)) : 0;
  const frequency = (bestBin + fraction) * spectrum.binHz;
  return {frequency, power: interpolatePower(spectrum, frequency)};
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) * 0.5;
}

function weightedMedian(values) {
  const sorted = [...values].filter(item => item.weight > 0 && Number.isFinite(item.value)).sort((a, b) => a.value - b.value);
  if (!sorted.length) return null;
  const totalWeight = sorted.reduce((sum, item) => sum + item.weight, 0);
  let cumulative = 0;
  for (const item of sorted) {
    cumulative += item.weight;
    if (cumulative >= totalWeight * 0.5) return item.value;
  }
  return sorted[sorted.length - 1].value;
}

function medianSidebandPower(spectrum, frequency) {
  const center = Math.round(frequency / spectrum.binHz);
  const oversample = spectrum.fftSize / spectrum.windowLength;
  // Hann's main lobe spans about two unpadded bins. Sidebands begin beyond it.
  const firstOffset = Math.max(3, Math.ceil(2.5 * oversample));
  const lastOffset = Math.max(firstOffset + 4, Math.ceil(6.5 * oversample));
  const powers = [];
  for (let offset = firstOffset; offset <= lastOffset; offset++) {
    for (const index of [center - offset, center + offset]) {
      if (index > 0 && index < spectrum.bins.length - 1) powers.push(spectrum.bins[index]);
    }
  }
  return Math.max(median(powers) ?? 0, spectrum.maximumPower * 1e-24, 1e-300);
}

function lowerBound(peaks, frequency) {
  let low = 0, high = peaks.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (peaks[middle].frequency < frequency) low = middle + 1;
    else high = middle;
  }
  return low;
}

function makePartialPeaks(spectrum, expectedHz) {
  const minF0 = expectedHz * 2 ** (-100 / 1200);
  const maxF0 = expectedHz * 2 ** (100 / 1200);
  const analysisLimitHz = spectrum.sampleRate * MAX_ANALYSIS_HZ_RATIO;
  const partials = [];
  for (let n = 1; n <= MAX_PARTIALS; n++) {
    const lowHz = modelFrequency(minF0, n, 0);
    const highHz = Math.min(analysisLimitHz, modelFrequency(maxF0, n, 0.02));
    if (lowHz >= analysisLimitHz) break;
    const low = Math.max(2, Math.floor(lowHz / spectrum.binHz));
    const high = Math.min(spectrum.bins.length - 2, Math.ceil(highHz / spectrum.binHz));
    const rawPeaks = [];
    let bandMaximum = 0;
    for (let i = low; i <= high; i++) bandMaximum = Math.max(bandMaximum, spectrum.bins[i]);
    for (let i = low + 1; i < high; i++) {
      if (spectrum.bins[i] < spectrum.bins[i - 1] || spectrum.bins[i] <= spectrum.bins[i + 1]) continue;
      const peak = peakFrequencyInRange(spectrum, (i - 0.6) * spectrum.binHz, (i + 0.6) * spectrum.binHz);
      if (peak.frequency > 0) rawPeaks.push({frequency: peak.frequency, power: peak.power, binHz: spectrum.binHz});
    }
    rawPeaks.sort((a, b) => a.frequency - b.frequency);
    const filteredPeaks = [];
    for (const peak of rawPeaks) {
      const sidebandPower = medianSidebandPower(spectrum, peak.frequency);
      const snrAmplitude = Math.sqrt(peak.power / sidebandPower);
      if (snrAmplitude < MIN_PEAK_SNR_AMPLITUDE) continue;
      // Sideband prominence is the local uniqueness measure. A competing peak
      // elsewhere in the wide B/f0 search band is not evidence against this peak.
      const uniquenessRatio = snrAmplitude;
      const amplitudeRatio = Math.sqrt(peak.power / Math.max(bandMaximum, 1e-300));
      if (n === 1 && expectedHz > 3000 && amplitudeRatio < HIGH_FUNDAMENTAL_MIN_AMPLITUDE_RATIO) continue;
      const snrEvidence = snrAmplitude / (snrAmplitude + 1.5);
      const uniquenessEvidence = uniquenessRatio / (uniquenessRatio + 1);
      const strength = Math.max(0, Math.min(1, snrEvidence * uniquenessEvidence));
      filteredPeaks.push({
        ...peak, n, lowHz, highHz, sidebandPower, snrAmplitude, uniquenessRatio,
        amplitudeRatio, strength, usable: uniquenessRatio >= MIN_LOCAL_UNIQUENESS
      });
    }
    filteredPeaks.sort((a, b) => a.frequency - b.frequency);
    partials.push({n, lowHz, highHz, bandMaximum, peaks: filteredPeaks});
  }
  return partials;
}

function candidateMatch(partial, predictedHz, radiusCents = LOCAL_MATCH_RADIUS_CENTS) {
  const peaks = partial.peaks;
  if (!peaks.length) return null;
  const radius = Math.max(0.5, radiusCents);
  const lowHz = predictedHz * 2 ** (-radius / 1200);
  const highHz = predictedHz * 2 ** (radius / 1200);
  const index = lowerBound(peaks, lowHz);
  let best = null;
  for (let i = Math.max(0, index - 1); i < Math.min(peaks.length, index + 6); i++) {
    const peak = peaks[i];
    if (peak.frequency > highHz) break;
    const residualCents = 1200 * Math.log2(peak.frequency / predictedHz);
    const proximity = Math.exp(-0.5 * (residualCents / Math.max(8, radius / 2)) ** 2);
    const value = peak.strength * proximity;
    if (!best || value > best.value) best = {...peak, residualCents, value};
  }
  return best;
}

function candidateScore(partials, expectedHz, cents, inharmonicity) {
  const f0 = expectedHz * 2 ** (cents / 1200);
  let weighted = 0, totalWeight = 0, matchedWeight = 0;
  const matches = [];
  for (const partial of partials) {
    const weight = 1 / partial.n;
    totalWeight += weight;
    const predicted = modelFrequency(f0, partial.n, inharmonicity);
    if (predicted >= partial.highHz || predicted <= partial.lowHz) continue;
    const match = candidateMatch(partial, predicted);
    if (!match) continue;
    weighted += weight * match.value;
    matchedWeight += weight;
    matches.push({...match, partial: partial.n, predictedFrequencyHz: predicted, weight});
  }
  const coverage = totalWeight > 0 ? matchedWeight / totalWeight : 0;
  const meanEvidence = matchedWeight > 0 ? weighted / matchedWeight : 0;
  return {score: coverage * meanEvidence, coverage, meanEvidence, matches};
}

function values(start, end, step) {
  const result = [];
  for (let value = start; value <= end + step * 1e-7; value += step) result.push(Number(value.toFixed(8)));
  if (result.length && result[result.length - 1] < end - step * 1e-7) result.push(end);
  return result;
}

function gridSearch(partials, expectedHz, centsValues, bValues, records) {
  let best = null;
  for (const cents of centsValues) {
    for (const inharmonicity of bValues) {
      const measurement = candidateScore(partials, expectedHz, cents, inharmonicity);
      const candidate = {cents, inharmonicity, ...measurement};
      records.push(candidate);
      if (!best || candidate.score > best.score) best = candidate;
    }
  }
  return best;
}

function weightedHuber(valuesWithWeights, delta = 3) {
  const total = valuesWithWeights.reduce((sum, item) => sum + item.weight, 0);
  if (!(total > 0)) return Infinity;
  return valuesWithWeights.reduce((sum, item) => {
    const value = Math.abs(item.value);
    const loss = value <= delta ? 0.5 * value * value : delta * (value - 0.5 * delta);
    return sum + item.weight * loss;
  }, 0) / total;
}

function fitAtInharmonicity(matches, expectedHz, inharmonicity) {
  const adjusted = matches.map(item => ({
    value: item.frequency / (item.partial * Math.sqrt(1 + inharmonicity * item.partial * item.partial)),
    weight: Math.max(0.02, item.strength) / item.partial,
    item
  }));
  const f0 = weightedMedian(adjusted);
  if (!(f0 > 0)) return null;
  const cents = 1200 * Math.log2(f0 / expectedHz);
  if (cents < -100 || cents > 100) return null;
  const residuals = adjusted.map(value => ({
    value: 1200 * Math.log2(value.value / f0),
    weight: value.weight
  }));
  return {f0, cents, inharmonicity, residuals, loss: weightedHuber(residuals)};
}

function robustFit(matches, expectedHz, initialB) {
  if (!matches.length) return null;
  let best = null;
  for (const B of values(0, 0.02, 0.00002)) {
    const fit = fitAtInharmonicity(matches, expectedHz, B);
    if (fit && (!best || fit.loss < best.loss || (fit.loss === best.loss && Math.abs(B - initialB) < Math.abs(best.inharmonicity - initialB)))) best = fit;
  }
  if (!best) return null;
  const refinementStart = Math.max(0, best.inharmonicity - 0.000025);
  const refinementEnd = Math.min(0.02, best.inharmonicity + 0.000025);
  for (const B of values(refinementStart, refinementEnd, 0.000001)) {
    const fit = fitAtInharmonicity(matches, expectedHz, B);
    if (fit && fit.loss < best.loss) best = fit;
  }

  let retained = matches;
  let fit = best;
  const residuals = matches.map(item => ({item, residual: Math.abs(1200 * Math.log2(
    item.frequency / modelFrequency(best.f0, item.partial, best.inharmonicity)
  ))}));
  const inliers = residuals.filter(item => item.residual <= MAX_PARTIAL_FIT_RESIDUAL_CENTS).map(item => item.item);
  if (inliers.length >= 2 && inliers.length < matches.length) {
    retained = inliers;
    let refined = null;
    for (const B of values(Math.max(0, best.inharmonicity - 0.0002), Math.min(0.02, best.inharmonicity + 0.0002), 0.000005)) {
      const candidate = fitAtInharmonicity(retained, expectedHz, B);
      if (candidate && (!refined || candidate.loss < refined.loss)) refined = candidate;
    }
    if (refined) fit = refined;
  }
  const finalResiduals = retained.map(item => ({
    item,
    residual: 1200 * Math.log2(item.frequency / modelFrequency(fit.f0, item.partial, fit.inharmonicity)),
    weight: Math.max(0.02, item.strength) / item.partial
  }));
  const residualMedian = weightedMedian(finalResiduals.map(item => ({value: Math.abs(item.residual), weight: item.weight}))) ?? 0;
  const partialF0s = retained.map(item => ({
    partial: item.partial,
    f0: item.frequency / (item.partial * Math.sqrt(1 + fit.inharmonicity * item.partial * item.partial)),
    frequency: item.frequency,
    residualCents: 1200 * Math.log2(item.frequency / modelFrequency(fit.f0, item.partial, fit.inharmonicity)),
    weight: Math.max(0.02, item.strength) / item.partial,
    snrAmplitude: item.snrAmplitude,
    uniquenessRatio: item.uniquenessRatio,
    amplitudeRatio: item.amplitudeRatio,
    usable: item.usable
  }));
  const weightedCenter = weightedMedian(partialF0s.map(item => ({value: item.f0, weight: item.weight})));
  const spread = Math.sqrt(partialF0s.reduce((sum, item) => sum + item.weight *
    (1200 * Math.log2(item.f0 / weightedCenter)) ** 2, 0) /
    Math.max(1e-30, partialF0s.reduce((sum, item) => sum + item.weight, 0)));
  const minFrequency = fit.f0;
  const binHz = matches[0]?.binHz ?? 0.5;
  const binUncertaintyCents = 1200 * Math.log2(1 + (binHz / Math.sqrt(12)) / minFrequency);
  const uncertainty = Math.max(binUncertaintyCents, residualMedian * 1.4826 / Math.sqrt(Math.max(1, retained.length)));
  return {fit, matches: retained, rejectedPartials: matches.filter(item => !retained.includes(item)).map(item => item.partial),
    partialF0s, spread, residual: Math.sqrt(finalResiduals.reduce((sum, item) => sum + item.weight * item.residual ** 2, 0) /
      Math.max(1e-30, finalResiduals.reduce((sum, item) => sum + item.weight, 0))), uncertainty};
}

function robustFitFixedInharmonicity(matches, expectedHz, fixedB) {
  if (!matches.length || !Number.isFinite(fixedB) || fixedB < 0 || fixedB > 0.02) return null;
  let fit = fitAtInharmonicity(matches, expectedHz, fixedB);
  if (!fit) return null;
  let retained = matches;
  const inliers = matches.filter(item => Math.abs(1200 * Math.log2(
    item.frequency / modelFrequency(fit.f0, item.partial, fixedB)
  )) <= MAX_PARTIAL_FIT_RESIDUAL_CENTS);
  if (inliers.length >= 2 && inliers.length < matches.length) {
    const refit = fitAtInharmonicity(inliers, expectedHz, fixedB);
    if (refit) {
      retained = inliers;
      fit = refit;
    }
  }
  const finalResiduals = retained.map(item => ({
    item,
    residual: 1200 * Math.log2(item.frequency / modelFrequency(fit.f0, item.partial, fixedB)),
    weight: Math.max(0.02, item.strength) / item.partial
  }));
  const residualMedian = weightedMedian(finalResiduals.map(item => ({
    value: Math.abs(item.residual), weight: item.weight
  }))) ?? 0;
  const partialF0s = retained.map(item => ({
    partial: item.partial,
    f0: item.frequency / (item.partial * Math.sqrt(1 + fixedB * item.partial * item.partial)),
    frequency: item.frequency,
    residualCents: 1200 * Math.log2(item.frequency / modelFrequency(fit.f0, item.partial, fixedB)),
    weight: Math.max(0.02, item.strength) / item.partial,
    snrAmplitude: item.snrAmplitude,
    uniquenessRatio: item.uniquenessRatio,
    amplitudeRatio: item.amplitudeRatio,
    usable: item.usable
  }));
  const weightedCenter = weightedMedian(partialF0s.map(item => ({value: item.f0, weight: item.weight})));
  const totalWeight = Math.max(1e-30, partialF0s.reduce((sum, item) => sum + item.weight, 0));
  const spread = Math.sqrt(partialF0s.reduce((sum, item) => sum + item.weight *
    (1200 * Math.log2(item.f0 / weightedCenter)) ** 2, 0) / totalWeight);
  const binHz = matches[0]?.binHz ?? 0.5;
  const binUncertaintyCents = 1200 * Math.log2(1 + (binHz / Math.sqrt(12)) / fit.f0);
  const uncertainty = Math.max(binUncertaintyCents,
    residualMedian * 1.4826 / Math.sqrt(Math.max(1, retained.length)));
  const residualWeight = Math.max(1e-30, finalResiduals.reduce((sum, item) => sum + item.weight, 0));
  return {
    fit,
    matches: retained,
    rejectedPartials: matches.filter(item => !retained.includes(item)).map(item => item.partial),
    partialF0s,
    spread,
    residual: Math.sqrt(finalResiduals.reduce((sum, item) => sum + item.weight * item.residual ** 2, 0) / residualWeight),
    uncertainty
  };
}

function describePartial(partial, used) {
  return {
    partial: partial.n,
    candidate_count: partial.peaks.length,
    used: Boolean(used),
    peak_frequency_hz: used?.frequency ?? null,
    peak_snr_amplitude: used?.snrAmplitude ?? null,
    local_uniqueness_ratio: used?.uniquenessRatio ?? null,
    amplitude_ratio: used?.amplitudeRatio ?? null,
    inferred_f0_hz: used?.f0 ?? null,
    residual_cents: used?.residualCents ?? null,
    usable: Boolean(used?.usable)
  };
}

function gridSearchFixedInharmonicity(partials, expectedHz, centsValues, fixedB, records) {
  let best = null;
  for (const cents of centsValues) {
    const measurement = candidateScore(partials, expectedHz, cents, fixedB);
    const candidate = {cents, inharmonicity: fixedB, ...measurement};
    records.push(candidate);
    if (!best || candidate.score > best.score) best = candidate;
  }
  return best;
}

function estimateSingleWindow(left, right, sampleRate, targetHz, onset, startMs, endMs, options = {}) {
  const hasFixedB = Object.prototype.hasOwnProperty.call(options, 'fixedInharmonicity');
  const fixedB = options.fixedInharmonicity;
  const reach = options.searchCents ?? 100;
  const [minB, maxB] = options.inharmonicityRange ?? [0, 0.02];
  const spectrum = makeSpectrum(left, right, sampleRate, onset, startMs, endMs, targetHz);
  const invalid = (reason, details = {}) => ({
    estimated_f0: null, pitch_error_cents: null, fitted_B: null,
    usable_partial_count: details.usedPartials?.length ?? 0,
    usable_partials: details.usedPartials?.map(item => item.partial) ?? [],
    partial_f0_spread_cents: details.spread ?? null,
    partial_fit_residual_cents: details.residual ?? null,
    estimated_uncertainty_cents: details.uncertainty ?? null,
    best_score: details.best?.score ?? 0,
    competing_score: details.competingScore ?? 0,
    confidence_ratio: details.confidenceRatio ?? 1,
    confidence_components: details.confidenceComponents ?? null,
    inferred_f0_by_partial: details.usedPartials ?? [],
    rejected_partials: details.rejectedPartials ?? [],
    partial_candidates: details.partials?.map(partial => describePartial(partial, details.usedPartials?.find(item => item.partial === partial.n))) ?? [],
    search_boundary_hit: details.searchBoundaryHit ?? false,
    measurement_valid: false, result: 'MEASUREMENT_INVALID', reason,
    analysis_start_index: spectrum?.start ?? null, analysis_end_index: spectrum?.end ?? null
  });
  if (!spectrum) return invalid('insufficient-analysis-window');
  if (hasFixedB && (!Number.isFinite(fixedB) || fixedB < 0 || fixedB > 0.02)) {
    return invalid('fixed-inharmonicity-out-of-range', {candidateFittedB: fixedB});
  }
  const partials = makePartialPeaks(spectrum, targetHz);
  const candidatePartials = partials.filter(partial => partial.peaks.length > 0);
  if (!candidatePartials.length) return invalid('no-trustworthy-local-partial-peaks', {partials});

  const records = [];
  let best;
  if (hasFixedB) {
    best = gridSearchFixedInharmonicity(partials, targetHz, values(-100, 100, 4), fixedB, records);
    for (const stage of [
      {centsRadius: 4, centsStep: 0.25},
      {centsRadius: 0.25, centsStep: 0.05}
    ]) {
      const next = gridSearchFixedInharmonicity(partials, targetHz,
        values(Math.max(-100, best.cents - stage.centsRadius),
          Math.min(100, best.cents + stage.centsRadius), stage.centsStep), fixedB, records);
      if (next.score >= best.score) best = next;
    }
  } else {
    best = gridSearch(partials, targetHz, values(-reach, reach, 4), values(minB, maxB, 0.0002), records);
    for (const stage of [
      {centsRadius: 4, centsStep: 0.25, bRadius: 0.0004, bStep: 0.00002},
      {centsRadius: 0.25, centsStep: 0.05, bRadius: 0.00004, bStep: 0.000002}
    ]) {
      const next = gridSearch(partials, targetHz,
        values(Math.max(-reach, best.cents - stage.centsRadius), Math.min(reach, best.cents + stage.centsRadius), stage.centsStep),
        values(Math.max(minB, best.inharmonicity - stage.bRadius), Math.min(maxB, best.inharmonicity + stage.bRadius), stage.bStep), records);
      if (next.score >= best.score) best = next;
    }
  }
  let competingScore = 0;
  for (const candidate of records) {
    if (Math.abs(candidate.cents - best.cents) >= 20) competingScore = Math.max(competingScore, candidate.score);
  }
  const confidenceRatio = Math.min(1e6, best.score / Math.max(competingScore, 1e-12));
  const searchBoundaryHit = Math.abs(best.cents) >= (hasFixedB ? 100 : reach) - 0.05;
  const matched = candidateScore(partials, targetHz, best.cents, best.inharmonicity).matches;
  const robust = hasFixedB
    ? robustFitFixedInharmonicity(matched, targetHz, fixedB)
    : robustFit(matched, targetHz, best.inharmonicity);
  if (!robust) return invalid(searchBoundaryHit ? 'pitch-search-boundary' : 'robust-partial-fit-failed', {best, competingScore, confidenceRatio, partials, searchBoundaryHit});
  const fittedCents = robust.fit.cents;
  const used = robust.partialF0s;
  const uniqueCount = used.filter(item => item.usable && item.uniquenessRatio >= MIN_LOCAL_UNIQUENESS).length;
  const minUsedUniqueness = used.length ? Math.min(...used.map(item => item.uniquenessRatio)) : 0;
  const minSnr = used.length ? Math.min(...used.map(item => item.snrAmplitude)) : 0;
  const confidenceComponents = {
    partial_consistency: Math.exp(-robust.spread / MAX_PARTIAL_F0_SPREAD_CENTS),
    fit_residual: Math.exp(-robust.residual / MAX_PARTIAL_FIT_RESIDUAL_CENTS),
    uncertainty: Math.exp(-robust.uncertainty / MAX_MEASUREMENT_UNCERTAINTY_CENTS),
    local_uniqueness: Math.min(1, minUsedUniqueness / 2),
    minimum_snr_amplitude: minSnr
  };
  const requiredCount = targetHz < 1000 ? 2 : targetHz <= 3000 ? 2 : 1;
  const highFundamental = targetHz > 3000 ? used.find(item => item.partial === 1) : true;
  let reason = searchBoundaryHit ? 'pitch-search-boundary'
    : uniqueCount < requiredCount ? 'insufficient-coherent-partials'
      : targetHz < 1000 && uniqueCount < 2 ? 'insufficient-low-order-partials'
        : targetHz > 3000 && !highFundamental ? 'expected-f0-local-mode-not-supported'
          : robust.spread > MAX_PARTIAL_F0_SPREAD_CENTS ? 'partial-f0-disagreement'
            : robust.residual > MAX_PARTIAL_FIT_RESIDUAL_CENTS ? 'inharmonic-partial-fit-residual'
              : robust.uncertainty > MAX_MEASUREMENT_UNCERTAINTY_CENTS ? 'pitch-uncertainty-too-high'
                : null;
  const measurementValid = reason === null;
  return {
    estimated_f0: measurementValid ? robust.fit.f0 : null,
    pitch_error_cents: measurementValid ? fittedCents : null,
    candidate_estimated_f0: robust.fit.f0,
    candidate_pitch_error_cents: fittedCents,
    candidate_fitted_B: hasFixedB ? fixedB : robust.fit.inharmonicity,
    fitted_B: measurementValid ? (hasFixedB ? fixedB : robust.fit.inharmonicity) : null,
    inharmonicity_basis: hasFixedB ? 'fixed-note-level' : 'free-single-window',
    usable_partial_count: used.length,
    usable_partials: used.map(item => item.partial),
    partial_f0_spread_cents: robust.spread,
    partial_fit_residual_cents: robust.residual,
    estimated_uncertainty_cents: robust.uncertainty,
    best_score: best.score,
    competing_score: competingScore,
    confidence_ratio: confidenceRatio,
    confidence_components: confidenceComponents,
    inferred_f0_by_partial: used,
    rejected_partials: robust.rejectedPartials,
    partial_candidates: partials.map(partial => describePartial(partial, used.find(item => item.partial === partial.n))),
    search_boundary_hit: searchBoundaryHit,
    measurement_valid: measurementValid,
    result: !measurementValid ? 'MEASUREMENT_INVALID' : Math.abs(fittedCents) <= 15 ? 'PASS' : 'FAIL',
    reason,
    analysis_start_index: spectrum.start,
    analysis_end_index: spectrum.end
  };
}

function defaultAnalysisWindows(targetHz, startMs) {
  const base = startMs - DEFAULT_WINDOW_MS[0];
  const windows = targetHz < 100 ? [[20, 420], [480, 880]]
    : targetHz < 250 ? [[20, 320], [360, 660]]
    : targetHz < 1000 ? [[20, 240], [270, 490]]
      : targetHz <= 3000 ? [[180, 340], [420, 580]]
        : targetHz > 3000 ? [[80, 240], [300, 460]]
          : [[20, 160], [180, 320]];
  return windows.map(([start, end]) => [start + base, end + base]);
}

function getPianoPitchAnalysisPlan(expectedMidiPitch, {
  sampleRate = 48000,
  blockSize = 2048,
  minimumDurationMs = 1600,
  startMs = DEFAULT_WINDOW_MS[0]
} = {}) {
  const targetHz = midiToHz(expectedMidiPitch);
  if (!(sampleRate > 0) || !Number.isInteger(blockSize) || blockSize <= 0
    || !(minimumDurationMs > 0) || !(targetHz > 0)) {
    throw new RangeError('expected MIDI pitch, sample rate, block size, and minimum duration must be valid');
  }
  const windows = defaultAnalysisWindows(targetHz, startMs);
  const lowRegisterWindows = targetHz < 100 ? (() => {
    const halfCount = LOW_REGISTER_FFT_SIZE / 2;
    const halfDurationMs = halfCount * 1000 / sampleRate;
    const fullEndMs = LOW_REGISTER_START_MS + LOW_REGISTER_FFT_SIZE * 1000 / sampleRate;
    const make = (startMs, endMs, sampleCount) => ({startMs, endMs, sampleCount,
      startFrame: Math.floor(sampleRate * startMs / 1000),
      endFrame: Math.floor(sampleRate * endMs / 1000)});
    return {
      full: make(LOW_REGISTER_START_MS, fullEndMs, LOW_REGISTER_FFT_SIZE),
      early: make(LOW_REGISTER_START_MS, LOW_REGISTER_START_MS + halfDurationMs, halfCount),
      late: make(LOW_REGISTER_START_MS + halfDurationMs, fullEndMs, halfCount)
    };
  })() : null;
  const lowRegisterWindow = lowRegisterWindows?.full ?? null;
  const maximumWindowEndMs = Math.max(...windows.map(window => window[1]), lowRegisterWindow?.endMs ?? 0);
  const alignmentMarginFrames = blockSize;
  const requiredWindowFrames = lowRegisterWindow
    ? lowRegisterWindow.startFrame + lowRegisterWindow.sampleCount
    : Math.ceil(maximumWindowEndMs * sampleRate / 1000);
  const minimumFrames = Math.ceil(minimumDurationMs * sampleRate / 1000);
  const requiredFrames = Math.ceil(Math.max(
    minimumFrames,
    requiredWindowFrames + alignmentMarginFrames
  ) / blockSize) * blockSize;
  return {
    expectedMidiPitch,
    expectedF0: targetHz,
    sampleRate,
    blockSize,
    windows,
    lowRegisterWindow,
    lowRegisterWindows,
    maximumWindowEndMs,
    alignmentMarginFrames,
    requiredFrames,
    requiredDurationMs: requiredFrames * 1000 / sampleRate
  };
}

function estimatePianoPitchLegacy(left, right, {
  sampleRate = 48000,
  expectedMidiPitch,
  expectedF0,
  onsetIndex = null,
  startMs = DEFAULT_WINDOW_MS[0],
  endMs = DEFAULT_WINDOW_MS[1],
  analysisWindows = null,
  autocorrelationEndMs = 350,
  searchCents = 100, // notes of 100 Hz and above, like the next one
  inharmonicityRange = [0, 0.02]
} = {}) {
  if (!(left instanceof Float32Array || left instanceof Float64Array)
    || !(right instanceof Float32Array || right instanceof Float64Array)
    || left.length !== right.length) {
    throw new TypeError('left and right must be equal-length Float32Array or Float64Array buffers');
  }
  const targetHz = Number.isFinite(expectedF0) ? expectedF0 : midiToHz(expectedMidiPitch);
  if (!(sampleRate > 0) || !(targetHz > 0) || !(endMs > startMs)) throw new RangeError('sampleRate, expected MIDI pitch or f0, and analysis window must be valid');
  const onset = Number.isInteger(onsetIndex) ? Math.max(0, Math.min(left.length, onsetIndex)) : detectOnset(left, right, sampleRate);
  const windows = analysisWindows || defaultAnalysisWindows(targetHz, startMs);
  if (!Array.isArray(windows) || windows.length < 2 || windows.some(window => !Array.isArray(window) || window.length !== 2 || !(window[1] > window[0]))) {
    throw new RangeError('analysisWindows must contain at least two increasing [startMs, endMs] windows');
  }
  const windowResults = windows.map(([windowStart, windowEnd]) => ({
    start_ms: windowStart, end_ms: windowEnd,
    ...estimateSingleWindow(left, right, sampleRate, targetHz, onset, windowStart, windowEnd, {searchCents, inharmonicityRange})
  }));
  const auto = estimateExpectedPitch(left, right, targetHz, sampleRate, {
    onset, startMs, endMs: Math.max(autocorrelationEndMs, ...windows.map(window => window[1]))
  });
  const autocorrelationCents = auto?.cents ?? null;
  const validWindows = windowResults.filter(window => window.measurement_valid && Number.isFinite(window.pitch_error_cents));
  const invalid = (reason, details = {}) => ({
    estimated_f0: null, pitch_error_cents: null, fitted_B: null,
    usable_partial_count: details.usablePartialCount ?? 0,
    usable_partials: details.usablePartials ?? [],
    partial_peak_frequencies_hz: [],
    best_score: details.bestScore ?? 0,
    competing_score: details.competingScore ?? 0,
    confidence_ratio: details.confidenceRatio ?? 1,
    confidence_components: details.confidenceComponents ?? null,
    partial_f0_spread_cents: details.partialF0SpreadCents ?? null,
    partial_fit_residual_cents: details.partialFitResidualCents ?? null,
    estimated_uncertainty_cents: details.uncertaintyCents ?? null,
    window_pitch_spread_cents: details.windowPitchSpreadCents ?? null,
    autocorrelation_pitch_cents: autocorrelationCents,
    estimator_disagreement_cents: null,
    search_boundary_hit: windowResults.some(window => window.search_boundary_hit),
    window_results: windowResults,
    measurement_valid: false,
    result: 'MEASUREMENT_INVALID', reason, onset_index: onset
  });

  if (windowResults.some(window => window.search_boundary_hit)) return invalid('pitch-search-boundary');
  if (validWindows.length !== windowResults.length) return invalid('insufficient-valid-analysis-windows');
  const pitchValues = validWindows.map(window => window.pitch_error_cents);
  const windowPitchSpreadCents = Math.max(...pitchValues) - Math.min(...pitchValues);
  const unstablePitchTrajectory = windowPitchSpreadCents > MAX_WINDOW_PITCH_SPREAD_CENTS;
  const worstPitchWindow = validWindows.reduce((worst, window) =>
    Math.abs(window.pitch_error_cents) > Math.abs(worst.pitch_error_cents) ? window : worst);
  // When individually valid windows disagree, preserve the worst absolute
  // window error as a physical pitch failure instead of hiding it in a median
  // or relabeling the measured pitch movement as invalid instrumentation.
  const pitchCents = unstablePitchTrajectory ? worstPitchWindow.pitch_error_cents : median(pitchValues);
  const fittedB = median(validWindows.map(window => window.fitted_B));
  const confidenceRatio = Math.min(1e6, validWindows.reduce((product, window) => product * Math.max(window.confidence_ratio, 1e-12), 1));
  const partialF0SpreadCents = Math.max(...validWindows.map(window => window.partial_f0_spread_cents ?? 0));
  const partialFitResidualCents = Math.max(...validWindows.map(window => window.partial_fit_residual_cents ?? 0));
  const uncertaintyCents = Math.max(...validWindows.map(window => window.estimated_uncertainty_cents ?? 0));
  if (partialF0SpreadCents > MAX_PARTIAL_F0_SPREAD_CENTS) return invalid('partial-f0-disagreement', {windowPitchSpreadCents, confidenceRatio, partialF0SpreadCents, partialFitResidualCents, uncertaintyCents});
  if (partialFitResidualCents > MAX_PARTIAL_FIT_RESIDUAL_CENTS) return invalid('inharmonic-partial-fit-residual', {windowPitchSpreadCents, confidenceRatio, partialF0SpreadCents, partialFitResidualCents, uncertaintyCents});
  if (uncertaintyCents > MAX_MEASUREMENT_UNCERTAINTY_CENTS) return invalid('pitch-uncertainty-too-high', {windowPitchSpreadCents, confidenceRatio, partialF0SpreadCents, partialFitResidualCents, uncertaintyCents});

  const commonPartials = validWindows[0].usable_partials.filter(partial => validWindows.every(window => window.usable_partials.includes(partial)));
  const requiredCrossWindowPartials = targetHz < 1000 ? 2 : targetHz <= 3000 ? 2 : 1;
  if (!unstablePitchTrajectory && (commonPartials.length < requiredCrossWindowPartials || (targetHz > 3000 && !commonPartials.includes(1)))) {
    const details = {usablePartialCount: commonPartials.length, usablePartials: commonPartials,
      windowPitchSpreadCents, confidenceRatio, partialF0SpreadCents, partialFitResidualCents, uncertaintyCents};
    // From 1 kHz up the overtones fade within the first window, so the fundamental alone may be common to both.
    // It is then measured directly; the inharmonicity comes from the window with the most partials.
    if (targetHz < 1000 || !commonPartials.includes(1)) return invalid('insufficient-cross-window-partial-agreement', details);
    const fullest = validWindows.reduce((best, window) => window.usable_partial_count > best.usable_partial_count ? window : best);
    const fundamentals = validWindows.map(window => window.inferred_f0_by_partial.find(item => item.partial === 1).frequency);
    const errors = fundamentals.map(hz => 1200 * Math.log2(hz / modelFrequency(targetHz, 1, fullest.fitted_B)));
    const spread = Math.max(...errors) - Math.min(...errors);
    const cents = errors.reduce((worst, value) => Math.abs(value) > Math.abs(worst) ? value : worst);
    const stable = spread <= MAX_WINDOW_PITCH_SPREAD_CENTS;
    return {
      ...invalid(stable ? null : 'analysis-window-pitch-instability', details),
      estimated_f0: targetHz * 2 ** (cents / 1200), pitch_error_cents: cents, fitted_B: fullest.fitted_B,
      partial_peak_frequencies_hz: [{partial: 1, frequency_hz: median(fundamentals)}],
      fundamental_window_errors_cents: errors,
      estimator_disagreement_cents: autocorrelationCents === null ? null : Math.abs(cents - autocorrelationCents),
      measurement_valid: true, measurement_basis: 'cross-window-fundamental',
      result: stable && Math.abs(cents) <= 15 ? 'PASS' : 'FAIL'
    };
  }
  const usedCommon = commonPartials.map(partial => {
    const measurements = validWindows.map(window => window.inferred_f0_by_partial.find(item => item.partial === partial));
    return {
      partial,
      frequency_hz: median(measurements.map(item => item.frequency)),
      inferred_f0_hz: median(measurements.map(item => item.f0)),
      amplitude_ratio: median(measurements.map(item => item.amplitudeRatio)),
      local_uniqueness_ratio: median(measurements.map(item => item.uniquenessRatio))
    };
  });
  const confidenceComponents = {
    partial_consistency: Math.exp(-partialF0SpreadCents / MAX_PARTIAL_F0_SPREAD_CENTS),
    fit_residual: Math.exp(-partialFitResidualCents / MAX_PARTIAL_FIT_RESIDUAL_CENTS),
    uncertainty: Math.exp(-uncertaintyCents / MAX_MEASUREMENT_UNCERTAINTY_CENTS),
    independent_window_agreement: Math.exp(-windowPitchSpreadCents / MAX_WINDOW_PITCH_SPREAD_CENTS),
    local_peak_uniqueness: Math.min(...validWindows.map(window => window.confidence_components?.local_uniqueness ?? 0))
  };
  return {
    estimated_f0: targetHz * 2 ** (pitchCents / 1200),
    pitch_error_cents: pitchCents,
    fitted_B: fittedB,
    usable_partial_count: Math.min(...validWindows.map(window => window.usable_partial_count)),
    usable_partials: commonPartials,
    partial_peak_frequencies_hz: usedCommon,
    best_score: validWindows.reduce((sum, window) => sum + window.best_score, 0) / validWindows.length,
    competing_score: validWindows.reduce((sum, window) => sum + window.competing_score, 0) / validWindows.length,
    confidence_ratio: confidenceRatio,
    confidence_components: confidenceComponents,
    partial_f0_spread_cents: partialF0SpreadCents,
    partial_fit_residual_cents: partialFitResidualCents,
    estimated_uncertainty_cents: uncertaintyCents,
    window_pitch_spread_cents: windowPitchSpreadCents,
    window_pitch_errors_cents: validWindows.map(window => window.pitch_error_cents),
    worst_window_pitch_error_cents: worstPitchWindow.pitch_error_cents,
    shared_usable_partial_count: commonPartials.length,
    shared_usable_partials: commonPartials,
    autocorrelation_pitch_cents: autocorrelationCents,
    estimator_disagreement_cents: autocorrelationCents === null ? null : Math.abs(pitchCents - autocorrelationCents),
    search_boundary_hit: false,
    measurement_valid: true,
    window_results: windowResults,
    measurement_basis: unstablePitchTrajectory ? 'individually-valid-window-pitch-trajectory' : 'stable-cross-window-harmonic-comb',
    result: !unstablePitchTrajectory && Math.abs(pitchCents) <= 15 ? 'PASS' : 'FAIL',
    reason: unstablePitchTrajectory ? 'analysis-window-pitch-instability' : null,
    onset_index: onset
  };
}

function recoverSpectralBaseF0(h1Hz, h2Hz, expectedHz, h1Prominence, h2Prominence) {
  const invalid = reason => ({eligible: false, reason, h1Hz, h2Hz, h1Prominence, h2Prominence,
    r2: null, denominator: null, B_A: null, f0_A: null, cents_A: null});
  if (![h1Hz, h2Hz, expectedHz, h1Prominence, h2Prominence].every(Number.isFinite)
    || !(h1Hz > 0) || !(h2Hz > h1Hz) || !(expectedHz > 0)) return invalid('missing-or-invalid-harmonic-peak');
  if (h1Prominence < LOW_REGISTER_MIN_FUNDAMENTAL_PROMINENCE
    || h2Prominence < LOW_REGISTER_MIN_FUNDAMENTAL_PROMINENCE) return invalid('insufficient-h1-h2-prominence');
  const r2 = (h2Hz / (2 * h1Hz)) ** 2;
  const denominator = 4 - r2;
  if (!(denominator > 0)) return {...invalid('invalid-inharmonicity-denominator'), r2, denominator};
  const B_A = (r2 - 1) / denominator;
  // Permit only floating-point comparison roundoff at the closed domain endpoints;
  // preserve the computed B_A unchanged and never clamp the measurement.
  const domainRoundoff = 1e-12;
  if (!Number.isFinite(B_A) || B_A < -domainRoundoff || B_A > 0.02 + domainRoundoff) {
    return {...invalid('inharmonicity-out-of-range'), r2, denominator, B_A};
  }
  const f0_A = h1Hz / Math.sqrt(1 + B_A);
  const cents_A = 1200 * Math.log2(f0_A / expectedHz);
  if (!Number.isFinite(f0_A) || !Number.isFinite(cents_A)) return {...invalid('non-finite-base-f0'), r2, denominator, B_A};
  return {eligible: true, reason: null, h1Hz, h2Hz, h1Prominence, h2Prominence,
    r2, denominator, B_A, f0_A, cents_A};
}

function peakInPhysicalBand(magnitude, binHz, expectedHz, lowHz, highHz) {
  if (!(lowHz > 0) || !(highHz > lowHz)) return null;
  const centerHz = Math.sqrt(lowHz * highHz);
  const maxCents = Math.max(1200 * Math.log2(centerHz / lowHz), 1200 * Math.log2(highHz / centerHz));
  const peak = peakNearExpected(magnitude, binHz, centerHz, maxCents);
  return peak && peak.hz >= lowHz && peak.hz <= highHz ? peak : null;
}

function classifyLowRegisterWindows(windows, {measurementBasis = 'low-register-multi-window-inharmonic-comb'} = {}) {
  const names = ['full', 'early', 'late'];
  const validNames = names.filter(name => windows[name]?.measurement_valid === true
    && Number.isFinite(windows[name].pitch_error_cents));
  const values = validNames.map(name => windows[name].pitch_error_cents);
  const spread = values.length >= 2 ? Math.max(...values) - Math.min(...values) : null;
  const trajectoryFailure = validNames.length === 3 && spread > LOW_REGISTER_AGREEMENT_CENTS;
  if (trajectoryFailure) {
    const worstName = validNames.reduce((worst, name) =>
      Math.abs(windows[name].pitch_error_cents) > Math.abs(windows[worst].pitch_error_cents) ? name : worst, validNames[0]);
    return {measurement_valid: true, result: 'FAIL', reason: 'analysis-window-pitch-instability',
      pitch_error_cents: windows[worstName].pitch_error_cents, estimated_f0: windows[worstName].estimated_f0,
      fitted_B: windows[worstName].fitted_B, valid_window_names: validNames, stable_cluster_names: [],
      stable_cluster_spread_cents: null, overall_valid_window_spread_cents: spread,
      measurement_basis: measurementBasis === 'low-register-fixed-B-multi-window'
        ? 'low-register-fixed-B-pitch-trajectory' : 'low-register-multi-window-pitch-trajectory', physical_instability: true};
  }
  if (validNames.length < 2) return {measurement_valid: false, result: 'MEASUREMENT_INVALID',
    reason: 'insufficient-valid-low-register-windows', pitch_error_cents: null, estimated_f0: null,
    fitted_B: null, valid_window_names: validNames, stable_cluster_names: [],
    stable_cluster_spread_cents: null, overall_valid_window_spread_cents: spread,
    measurement_basis: null, physical_instability: false};
  if (spread > LOW_REGISTER_AGREEMENT_CENTS) return {measurement_valid: false, result: 'MEASUREMENT_INVALID',
    reason: 'low-register-window-disagreement', pitch_error_cents: null, estimated_f0: null,
    fitted_B: null, valid_window_names: validNames, stable_cluster_names: [],
    stable_cluster_spread_cents: null, overall_valid_window_spread_cents: spread,
    measurement_basis: null, physical_instability: false};
  const cents = median(values);
  const selectedFits = validNames.map(name => windows[name]);
  const bValues = selectedFits.map(fit => fit.fitted_B).filter(Number.isFinite);
  const expectedF0 = selectedFits.find(fit => Number.isFinite(fit.expected_f0))?.expected_f0;
  const estimatedF0 = Number.isFinite(expectedF0) ? expectedF0 * 2 ** (cents / 1200)
    : median(selectedFits.map(fit => fit.estimated_f0).filter(Number.isFinite));
  return {measurement_valid: true, result: Math.abs(cents) <= 15 ? 'PASS' : 'FAIL', reason: null,
    pitch_error_cents: cents, estimated_f0: estimatedF0,
    fitted_B: bValues.length ? median(bValues) : null, valid_window_names: validNames,
    stable_cluster_names: validNames, stable_cluster_spread_cents: spread,
    overall_valid_window_spread_cents: spread,
    measurement_basis: measurementBasis, physical_instability: false};
}

function estimateLowRegisterPitch(left, right, options, sampleRate, targetHz, onset) {
  const legacy = estimatePianoPitchLegacy(left, right, {...options, sampleRate});
  const fullEndMs = LOW_REGISTER_START_MS + LOW_REGISTER_FFT_SIZE * 1000 / sampleRate;
  const halfSampleCount = LOW_REGISTER_FFT_SIZE / 2;
  const halfDurationMs = halfSampleCount * 1000 / sampleRate;
  const startIndex = onset + Math.floor(sampleRate * LOW_REGISTER_START_MS / 1000);
  const requiredEndIndex = startIndex + LOW_REGISTER_FFT_SIZE;
  const enoughSamples = requiredEndIndex <= left.length && requiredEndIndex <= right.length;
  const windowPlans = [
    {name: 'full', startMs: LOW_REGISTER_START_MS, endMs: fullEndMs, sampleCount: LOW_REGISTER_FFT_SIZE},
    {name: 'early', startMs: LOW_REGISTER_START_MS, endMs: LOW_REGISTER_START_MS + halfDurationMs, sampleCount: halfSampleCount},
    {name: 'late', startMs: LOW_REGISTER_START_MS + halfDurationMs, endMs: fullEndMs, sampleCount: halfSampleCount}
  ];
  const freeFits = {};
  for (const plan of windowPlans) {
    const fit = estimateSingleWindow(left, right, sampleRate, targetHz, onset, plan.startMs, plan.endMs);
    const exactWindow = Number.isInteger(fit.analysis_start_index) && Number.isInteger(fit.analysis_end_index)
      && fit.analysis_end_index - fit.analysis_start_index === plan.sampleCount;
    freeFits[plan.name] = {
      ...fit,
      start_ms: plan.startMs,
      end_ms: plan.endMs,
      sample_count: plan.sampleCount,
      exact_window: exactWindow,
      measurement_valid: fit.measurement_valid && exactWindow,
      result: !exactWindow ? 'MEASUREMENT_INVALID' : fit.result,
      reason: !exactWindow ? 'non-exact-low-register-window' : fit.reason
    };
  }
  const fullFreeFit = freeFits.full;
  const BnoteValid = fullFreeFit.measurement_valid === true
    && Number.isFinite(fullFreeFit.fitted_B) && fullFreeFit.fitted_B >= 0 && fullFreeFit.fitted_B <= 0.02;
  const Bnote = BnoteValid ? fullFreeFit.fitted_B : null;
  const fixedFits = {};
  if (BnoteValid) {
    for (const plan of windowPlans) {
      const fit = estimateSingleWindow(left, right, sampleRate, targetHz, onset,
        plan.startMs, plan.endMs, {fixedInharmonicity: Bnote});
      const exactWindow = Number.isInteger(fit.analysis_start_index) && Number.isInteger(fit.analysis_end_index)
        && fit.analysis_end_index - fit.analysis_start_index === plan.sampleCount;
      fixedFits[plan.name] = {
        ...fit,
        start_ms: plan.startMs,
        end_ms: plan.endMs,
        sample_count: plan.sampleCount,
        exact_window: exactWindow,
        expected_f0: targetHz,
        measurement_valid: fit.measurement_valid && exactWindow,
        result: !exactWindow ? 'MEASUREMENT_INVALID' : fit.result,
        reason: !exactWindow ? 'non-exact-low-register-window' : fit.reason,
        inharmonicity_basis: 'fixed-note-level'
      };
    }
  } else {
    for (const plan of windowPlans) {
      fixedFits[plan.name] = {
        ...freeFits[plan.name],
        estimated_f0: null,
        pitch_error_cents: null,
        candidate_estimated_f0: null,
        candidate_pitch_error_cents: null,
        fitted_B: null,
        candidate_fitted_B: null,
        best_score: null,
        competing_score: null,
        confidence_ratio: null,
        confidence_components: null,
        usable_partial_count: 0,
        usable_partials: [],
        inferred_f0_by_partial: [],
        rejected_partials: [],
        partial_candidates: [],
        inharmonicity_basis: 'fixed-note-level',
        measurement_valid: false,
        result: 'MEASUREMENT_INVALID',
        reason: 'note-level-inharmonicity-unresolved',
        expected_f0: targetHz
      };
    }
  }

  const spectralWindow = spectrum(left, right, sampleRate, onset, LOW_REGISTER_START_MS,
    LOW_REGISTER_FFT_SIZE);
  const baseMinHz = targetHz * 2 ** (-LOW_REGISTER_MAX_DEVIATION_CENTS / 1200);
  const baseMaxHz = targetHz * 2 ** (LOW_REGISTER_MAX_DEVIATION_CENTS / 1200);
  const h1Peak = spectralWindow?.sampleCount === LOW_REGISTER_FFT_SIZE
    ? peakInPhysicalBand(spectralWindow.magnitude, spectralWindow.binHz, targetHz,
      baseMinHz, baseMaxHz * Math.sqrt(1.02)) : null;
  const h2Peak = spectralWindow?.sampleCount === LOW_REGISTER_FFT_SIZE
    ? peakInPhysicalBand(spectralWindow.magnitude, spectralWindow.binHz, targetHz,
      2 * baseMinHz, 2 * baseMaxHz * Math.sqrt(1.08)) : null;
  const h1Prominence = h1Peak
    ? spectralPeakProminence(spectralWindow.magnitude, spectralWindow.binHz, h1Peak.hz, h1Peak.amplitude) : null;
  const h2Prominence = h2Peak
    ? spectralPeakProminence(spectralWindow.magnitude, spectralWindow.binHz, h2Peak.hz, h2Peak.amplitude) : null;
  const spectralBase = h1Peak && h2Peak
    ? recoverSpectralBaseF0(h1Peak.hz, h2Peak.hz, targetHz, h1Prominence, h2Prominence)
    : {eligible: false, reason: !h1Peak ? 'missing-h1-peak' : 'missing-h2-peak', h1Hz: h1Peak?.hz ?? null,
      h2Hz: h2Peak?.hz ?? null, h1Prominence, h2Prominence, r2: null, denominator: null,
      fittedB: null, f0: null, cents: null};
  const spectralFundamental = {name: 'spectralBaseF0', ...spectralBase,
    cents: spectralBase.cents_A, frequencyHz: spectralBase.f0_A,
    rawH1Cents: h1Peak ? 1200 * Math.log2(h1Peak.hz / targetHz) : null,
    windowSampleCount: spectralWindow?.sampleCount ?? 0};

  const autocorrelation = estimateExpectedPitch(left, right, targetHz, sampleRate, {
    onset,
    startMs: LOW_REGISTER_START_MS,
    endMs: fullEndMs,
    maxDeviationCents: 85
  });
  const autocorrelationSource = {
    name: 'autocorrelation',
    eligible: Boolean(autocorrelation && Number.isFinite(autocorrelation.cents)),
    cents: autocorrelation?.cents ?? null,
    frequencyHz: autocorrelation?.hz ?? null,
    score: autocorrelation?.score ?? null
  };

  const harmonicFit = fullFreeFit;
  const harmonicCents = harmonicFit.measurement_valid ? harmonicFit.pitch_error_cents : harmonicFit.candidate_pitch_error_cents;
  const harmonicComb = {
    name: 'harmonicComb',
    eligible: Boolean(harmonicFit.measurement_valid && Number.isFinite(harmonicFit.pitch_error_cents)),
    cents: Number.isFinite(harmonicCents) ? harmonicCents : null,
    frequencyHz: harmonicFit.estimated_f0 ?? harmonicFit.candidate_estimated_f0 ?? null,
    fittedB: harmonicFit.fitted_B ?? harmonicFit.candidate_fitted_B ?? null,
    B_C: harmonicFit.fitted_B ?? harmonicFit.candidate_fitted_B ?? null,
    f0_C: harmonicFit.estimated_f0 ?? harmonicFit.candidate_estimated_f0 ?? null,
    cents_C: Number.isFinite(harmonicCents) ? harmonicCents : null,
    valid: harmonicFit.measurement_valid,
    diagnostics: harmonicFit
  };
  const sources = [spectralFundamental, autocorrelationSource, harmonicComb];
  const sourceSpread = spectralFundamental.eligible && harmonicComb.eligible
    ? Math.abs(spectralFundamental.cents - harmonicComb.cents) : null;
  const revision2Valid = spectralFundamental.eligible && harmonicComb.eligible
    && sourceSpread <= LOW_REGISTER_AGREEMENT_CENTS;
  const revision2Diagnostic = {
    estimator_revision: 2,
    measurement_valid: revision2Valid,
    result: !revision2Valid ? 'MEASUREMENT_INVALID'
      : Math.abs(harmonicFit.pitch_error_cents) <= 15 ? 'PASS' : 'FAIL',
    reason: revision2Valid ? null : 'low-register-spectral-comb-disagreement',
    pitch_error_cents: revision2Valid ? harmonicFit.pitch_error_cents : null,
    source_agreement_cents: sourceSpread
  };
  const revision3Classification = classifyLowRegisterWindows(Object.fromEntries(Object.entries(freeFits).map(([name, fit]) =>
    [name, {...fit, expected_f0: targetHz}])));
  const classification = BnoteValid
    ? classifyLowRegisterWindows(fixedFits, {measurementBasis: 'low-register-fixed-B-multi-window'})
    : {measurement_valid: false, result: 'MEASUREMENT_INVALID', reason: 'note-level-inharmonicity-unresolved',
      pitch_error_cents: null, estimated_f0: null, fitted_B: null, valid_window_names: [],
      stable_cluster_names: [], stable_cluster_spread_cents: null, overall_valid_window_spread_cents: null,
      measurement_basis: null, physical_instability: false};
  const {measurement_valid: measurementValid, result, reason, pitch_error_cents: cents,
    estimated_f0: estimatedF0, fitted_B: selectedB, valid_window_names: validWindows,
    stable_cluster_names: stableClusterNames, stable_cluster_spread_cents: stableClusterSpread,
    overall_valid_window_spread_cents: overallSpread, measurement_basis: measurementBasis,
    physical_instability: trajectoryFailure} = classification;
  const freeBValues = Object.values(freeFits).map(fit => fit.candidate_fitted_B ?? fit.fitted_B)
    .filter(Number.isFinite);
  const freeBSpread = freeBValues.length >= 2 ? Math.max(...freeBValues) - Math.min(...freeBValues) : null;
  const diagnostic = {
    estimator_revision: PITCH_ESTIMATOR_REVISION,
    note_level_B: Bnote,
    note_level_B_valid: BnoteValid,
    note_level_B_source: 'full-window-free-fit',
    full_free_fit: fullFreeFit,
    free_windows: freeFits,
    free_B_spread: freeBSpread,
    windows: fixedFits,
    valid_window_names: validWindows,
    stable_cluster_names: stableClusterNames,
    stable_cluster_spread_cents: stableClusterSpread,
    overall_valid_window_spread_cents: overallSpread,
    authoritative_cents: cents,
    measurement_basis: measurementBasis,
    physical_instability: trajectoryFailure,
    window_plan: Object.fromEntries(windowPlans.map(plan => [plan.name, {
      startMs: plan.startMs, endMs: plan.endMs, sampleCount: plan.sampleCount,
      startFrame: Math.floor(sampleRate * plan.startMs / 1000),
      endFrame: Math.floor(sampleRate * plan.endMs / 1000)
    }])),
    diagnostic_only: {
      stage2o_source_A: spectralFundamental,
      stage2o_autocorrelation: autocorrelationSource,
      revision2_result: revision2Diagnostic,
      revision3_result: revision3Classification,
      legacy_short_window_result: legacy
    }
  };
  return {
    ...legacy,
    estimated_f0: estimatedF0,
    pitch_error_cents: cents,
    fitted_B: selectedB,
    usable_partial_count: measurementValid ? Math.max(...validWindows.map(name => fixedFits[name].usable_partial_count)) : 0,
    usable_partials: measurementValid ? validWindows.flatMap(name => fixedFits[name].usable_partials) : [],
    partial_peak_frequencies_hz: Object.fromEntries(Object.entries(fixedFits).map(([name, fit]) => [name, fit.inferred_f0_by_partial])),
    best_score: fixedFits.full.best_score ?? legacy.best_score,
    confidence_ratio: fixedFits.full.confidence_ratio ?? legacy.confidence_ratio,
    confidence_components: fixedFits.full.confidence_components ?? legacy.confidence_components,
    autocorrelation_pitch_cents: autocorrelationSource.cents,
    estimator_disagreement_cents: overallSpread,
    window_pitch_errors_cents: Object.values(fixedFits).map(fit => fit.pitch_error_cents),
    measurement_valid: measurementValid,
    result,
    reason,
    pitch_estimator_revision: PITCH_ESTIMATOR_REVISION,
    measurement_basis: measurementBasis,
    low_register_diagnostics: {
      ...diagnostic,
      note_level_inharmonicity: {value: Bnote, valid: BnoteValid, source: 'full-window-free-fit',
        reason: BnoteValid ? null : 'note-level-inharmonicity-unresolved', fullFreeFit, freeBSpread},
      window: {startMs: LOW_REGISTER_START_MS, endMs: fullEndMs, sampleCount: LOW_REGISTER_FFT_SIZE,
        startIndex, endIndex: requiredEndIndex, available: enoughSamples},
      sources,
      agreement_cluster: {valid: stableClusterNames.length >= 2, sources: stableClusterNames,
        spreadCents: stableClusterSpread, medianCents: stableClusterNames.length >= 2
          ? median(validWindows.map(name => fixedFits[name].pitch_error_cents)) : null},
      clusterSpreadCents: stableClusterSpread,
      final_cents: cents,
      revision2_diagnostic: revision2Diagnostic,
      revision3_diagnostic: revision3Classification,
      legacy_diagnostic: legacy
    }
  };
}

function estimatePianoPitch(left, right, options = {}) {
  const sampleRate = options.sampleRate ?? 48000;
  const targetHz = Number.isFinite(options.expectedF0) ? options.expectedF0 : midiToHz(options.expectedMidiPitch);
  if (!(left instanceof Float32Array || left instanceof Float64Array)
    || !(right instanceof Float32Array || right instanceof Float64Array)
    || left.length !== right.length) {
    return estimatePianoPitchLegacy(left, right, options);
  }
  if (targetHz >= 100) {
    return {...estimatePianoPitchLegacy(left, right, options), pitch_estimator_revision: PITCH_ESTIMATOR_REVISION};
  }
  const onset = Number.isInteger(options.onsetIndex)
    ? Math.max(0, Math.min(left?.length ?? 0, options.onsetIndex))
    : detectOnset(left, right, sampleRate);
  return estimateLowRegisterPitch(left, right, options, sampleRate, targetHz, onset);
}

function analyzeBroadModalFamily(left, right, options = {}) {
  const sampleRate = options.sampleRate ?? 48000;
  const expectedF0 = Number.isFinite(options.expectedF0)
    ? options.expectedF0 : midiToHz(options.expectedMidiPitch);
  if (!(left instanceof Float32Array || left instanceof Float64Array)
    || !(right instanceof Float32Array || right instanceof Float64Array)
    || left.length !== right.length || !(sampleRate > 0) || !(expectedF0 > 0)) {
    return {result: 'MEASUREMENT_INVALID', reason: 'invalid-modal-analysis-input',
      expected_pitch_evidence: false};
  }
  const onset = Number.isInteger(options.onsetIndex)
    ? Math.max(0, Math.min(left.length, options.onsetIndex))
    : detectOnset(left, right, sampleRate);
  const startMs = options.startMs ?? 30;
  const endMs = options.endMs ?? 900;
  const analysis = makeSpectrum(left, right, sampleRate, onset,
    startMs, endMs, expectedF0);
  if (!analysis) {
    return {result: 'MEASUREMENT_INVALID', reason: 'insufficient-modal-analysis-window',
      expected_pitch_evidence: false};
  }

  // These bands span ±12% of the nominal f0, wider than the legacy ±100-cent
  // estimator, and measure both candidate modal lattices independently.
  const halfWidth = Math.max(4 * analysis.binHz, expectedF0 * 0.12);
  const maximumHz = Math.min(sampleRate * 0.45, analysis.binHz * (analysis.bins.length - 2));
  const integrate = centerHz => {
    const low = Math.max(1, Math.floor((centerHz - halfWidth) / analysis.binHz));
    const high = Math.min(analysis.bins.length - 2,
      Math.ceil((centerHz + halfWidth) / analysis.binHz));
    if (centerHz - halfWidth <= 0 || centerHz + halfWidth >= maximumHz || low > high) return null;
    let power = 0;
    for (let bin = low; bin <= high; bin++) power += analysis.bins[bin];
    return {centerHz, power, amplitude: Math.sqrt(power)};
  };
  const integerModes = [], halfIntegerModes = [];
  const maxOrder = Math.max(1, Math.min(options.maxOrder ?? 8,
    Math.floor(maximumHz / expectedF0)));
  for (let mode = 1; mode <= maxOrder; mode++) {
    const integer = integrate(mode * expectedF0);
    const half = integrate((mode - 0.5) * expectedF0);
    if (integer) integerModes.push({mode, ...integer});
    if (half) halfIntegerModes.push({mode: mode - 0.5, ...half});
  }
  const strongestIntegerAmplitude = Math.max(0, ...integerModes.map(mode => mode.amplitude));
  const halfIntegerIntegratedAmplitude = Math.sqrt(
    halfIntegerModes.reduce((sum, mode) => sum + mode.power, 0));
  if (!(strongestIntegerAmplitude > 0) && !(halfIntegerIntegratedAmplitude > 0)) {
    return {result: 'MEASUREMENT_INVALID', reason: 'no-modal-family-energy',
      expected_pitch_evidence: false, integerModes, halfIntegerModes};
  }
  const halfToIntegerDb = 20 * Math.log10(
    Math.max(halfIntegerIntegratedAmplitude, 1e-30) /
    Math.max(strongestIntegerAmplitude, 1e-30));
  const halfIntegerFamilyDetected = halfIntegerModes.filter(mode =>
    mode.amplitude > strongestIntegerAmplitude * 0.01).length >= 2;
  const result = halfIntegerFamilyDetected && halfToIntegerDb > 0
    ? 'HALF_INTEGER_FAMILY_DOMINANT' : 'INTEGER_FAMILY_DOMINANT';
  return {
    result,
    expected_pitch_evidence: result === 'INTEGER_FAMILY_DOMINANT' && halfToIntegerDb <= -24,
    half_integer_family_detected: halfIntegerFamilyDetected,
    half_integer_to_strongest_integer_db: halfToIntegerDb,
    half_integer_integrated_amplitude: halfIntegerIntegratedAmplitude,
    strongest_integer_component_amplitude: strongestIntegerAmplitude,
    integerModes,
    halfIntegerModes,
    analysis_window_ms: [startMs, endMs],
    band_half_width_hz: halfWidth,
    band_width_exceeds_legacy_search: true
  };
}

function analyzeIntegerModalSequence(left, right, options = {}) {
  const sampleRate = options.sampleRate ?? 48000;
  const expectedF0 = Number.isFinite(options.expectedF0)
    ? options.expectedF0 : midiToHz(options.expectedMidiPitch);
  if (!(left instanceof Float32Array || left instanceof Float64Array)
    || !(right instanceof Float32Array || right instanceof Float64Array)
    || left.length !== right.length || !(sampleRate > 0) || !(expectedF0 > 0)) {
    return {result: 'MEASUREMENT_INVALID', reason: 'invalid-modal-sequence-input', modes: []};
  }
  const onset = Number.isInteger(options.onsetIndex)
    ? Math.max(0, Math.min(left.length, options.onsetIndex))
    : detectOnset(left, right, sampleRate);
  const startMs = options.startMs ?? 60;
  const endMs = options.endMs ?? 1500;
  // The unpadded FFT keeps the multi-rate output regression bounded while
  // parabolic peak interpolation provides sub-bin frequency estimates.
  const analysis = makeSpectrum(left, right, sampleRate, onset,
    startMs, endMs, expectedF0, 1);
  if (!analysis) return {result: 'MEASUREMENT_INVALID', reason: 'insufficient-modal-sequence-window', modes: []};
  const count = Math.max(1, Math.min(8, options.modeCount ?? 8));
  const tolerance = options.tolerance ?? 0.01;
  const minimumProminenceDb = options.minimumProminenceDb ?? 8;
  const minimumRelativePeakDb = options.minimumRelativePeakDb ?? -66;
  const radiusHz = expectedF0 * 0.4;
  const modes = [];
  for (let mode = 1; mode <= count; mode++) {
    const expectedHz = mode * expectedF0;
    const peak = peakFrequencyInRange(analysis,
      Math.max(1, expectedHz - radiusHz), expectedHz + radiusHz);
    const relativeError = peak.frequency > 0
      ? Math.abs(peak.frequency / expectedHz - 1) : Infinity;
    const sidebandPower = peak.power > 0
      ? medianSidebandPower(analysis, peak.frequency) : Infinity;
    const prominenceDb = peak.power > 0 && sidebandPower > 0
      ? 10 * Math.log10(peak.power / sidebandPower) : -Infinity;
    modes.push({mode, expectedHz, measuredHz: peak.frequency,
      relativeError, peakPower: peak.power, sidebandPower, prominenceDb});
  }
  const strongestModePower = Math.max(0,...modes.map(item=>item.peakPower));
  for(const mode of modes){
    mode.relativePeakDb=mode.peakPower>0&&strongestModePower>0
      ?10*Math.log10(mode.peakPower/strongestModePower):-Infinity;
  }
  const valid = modes.length === count && modes.every(item =>
    item.peakPower > 0 && Number.isFinite(item.relativeError) && item.relativeError <= tolerance &&
    item.prominenceDb >= minimumProminenceDb && item.relativePeakDb >= minimumRelativePeakDb);
  return {result: valid ? 'INTEGER_MODAL_SEQUENCE' : 'MODAL_SEQUENCE_OUT_OF_TOLERANCE',
    expected_pitch_evidence: valid, tolerance, minimumProminenceDb,
    minimumRelativePeakDb, modes,
    analysis_window_ms: [startMs, endMs], bin_hz: analysis.binHz};
}

module.exports = {
  MIN_CONFIDENCE_RATIO,
  MAX_WINDOW_PITCH_SPREAD_CENTS,
  MAX_PARTIAL_F0_SPREAD_CENTS,
  MAX_PARTIAL_FIT_RESIDUAL_CENTS,
  PITCH_ESTIMATOR_REVISION,
  LOW_REGISTER_FFT_SIZE,
  LOW_REGISTER_START_MS,
  LOW_REGISTER_MAX_DEVIATION_CENTS,
  LOW_REGISTER_AGREEMENT_CENTS,
  LOW_REGISTER_MIN_FUNDAMENTAL_PROMINENCE,
  recoverSpectralBaseF0,
  estimateSingleWindow,
  classifyLowRegisterWindows,
  estimatePianoPitch,
  analyzeBroadModalFamily,
  analyzeIntegerModalSequence,
  midiToHz,
  defaultAnalysisWindows,
  getPianoPitchAnalysisPlan
};
