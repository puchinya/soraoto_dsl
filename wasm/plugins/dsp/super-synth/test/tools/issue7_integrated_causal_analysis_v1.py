#!/usr/bin/env python3
"""Read-only, bounded calculations for the Issue #7 integrated decision package.

This module deliberately does not render audio, alter production inputs, fit
parameters, or infer per-string identity from aggregate spectra.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
from pathlib import Path
from typing import Any, Iterable


EXPECTED_ANALYSIS_SHA256 = "1bfae853bf8cffe69df91969ea803b5023393085ed6b3493c0f703d95c2e1388"
EXPECTED_MANIFEST_SHA256 = "6d9c9ec2ba86aa1b52964840da98c110f06b4e5271f26015f61297eb8b1cdf13"
EXPECTED_SOURCE_HEAD = "79ac5ef889d0cce9f6cc43df0e343870fa701c40"
EXPECTED_PRODUCT_PIN = "5492f7e866005c46ce0d357e46974e8ffbbf0a0a"
EXPECTED_ACQUISITION_RUNNER_SHA256 = "dad3967f9bb640796a6b518ee3be399b8d04f1ad8f063a640236358ad75b8199"
EXPECTED_MATRIX_PITCHES = (80, 81, 82, 92, 93, 94, 104, 105, 106)
EXPECTED_MATRIX_VELOCITIES = (14, 54, 109)
EXPECTED_C4_CASES = ("m060_v025", "m060_v055", "m060_v090")

_C1 = 0.6931471805599453
_C2 = 0.2402265069591007
_C3 = 0.055504108664821576
_C4 = 0.009618129107628477
_C5 = 0.0013333558146428441
_C6 = 0.00015403530393381606
_C7 = 1.0 - (_C1 + _C2 + _C3 + _C4 + _C5 + _C6)


def f32(value: float) -> float:
    """Round to the binary32 value used by the current C implementation."""
    return struct.unpack("!f", struct.pack("!f", value))[0]


def adjacent_f32(value: float, toward_positive: bool) -> float:
    """Return the adjacent representable binary32 value for positive MIDI pitches."""
    value = f32(value)
    if value <= 0.0:
        raise ValueError("adjacent_f32 currently accepts positive values only")
    bits = struct.unpack("!I", struct.pack("!f", value))[0]
    bits += 1 if toward_positive else -1
    return struct.unpack("!f", struct.pack("!I", bits))[0]


def _add32(a: float, b: float) -> float:
    return f32(f32(a) + f32(b))


def _mul32(a: float, b: float) -> float:
    return f32(f32(a) * f32(b))


def legacy_fast_exp2(x: float) -> float:
    """Emulate plugin.c's float32 cubic and integer power-of-two scaling."""
    x = f32(x)
    n = int(x)
    if x < 0.0 and f32(n) != x:
        n -= 1
    frac = f32(x - f32(n))
    f2 = _mul32(frac, frac)
    f3 = _mul32(f2, frac)
    y = f32(1.0)
    y = _add32(y, _mul32(f32(0.69314718), frac))
    y = _add32(y, _mul32(_mul32(f32(0.24022651), frac), frac))
    y = _add32(y, _mul32(_mul32(_mul32(f32(0.05550411), frac), frac), frac))
    return f32(math.ldexp(y, n))


def candidate_exp2(x: float) -> float:
    """Endpoint-consistent degree-seven proposal, evaluated in binary64."""
    if not math.isfinite(x):
        raise ValueError("pitch exponent must be finite")
    n = math.floor(x)
    t = x - n
    p = 1.0 + t * (_C1 + t * (_C2 + t * (_C3 + t * (_C4 + t * (_C5 + t * (_C6 + t * _C7))))))
    return math.ldexp(p, n)


def legacy_midi_hz(pitch: float) -> float:
    """Float32 emulation of midi_hz() including its float pitch expression."""
    pitch = f32(pitch)
    exponent = f32(f32(pitch - f32(69.0)) / f32(12.0))
    return _mul32(f32(440.0), legacy_fast_exp2(exponent))


def candidate_midi_hz(pitch: float) -> float:
    """Proposed engine-9 helper semantics: float input, double polynomial, float output."""
    pitch = f32(pitch)
    exponent = (float(pitch) - 69.0) / 12.0
    return f32(440.0 * candidate_exp2(exponent))


def midi_frequency_error_cents(actual_hz: float, reference_hz: float) -> float:
    if actual_hz <= 0.0 or reference_hz <= 0.0:
        raise ValueError("frequency must be positive")
    return 1200.0 * math.log2(actual_hz / reference_hz)


def setup_segment(delay: float, segment_max: int = 4096) -> tuple[int, float]:
    """Mirror grand_setup_segment's clamp, ceil and fractional remainder."""
    if segment_max < 4:
        raise ValueError("segment_max must be at least four")
    delay = min(max(float(delay), 1.05), float(segment_max - 2))
    base = int(delay)
    length = base + (1 if float(base) < delay else 0)
    length = min(max(length, 2), segment_max - 2)
    frac = min(max(float(length) - delay, 0.0), 0.9999)
    return length, frac


def allpass_response(frac: float, frequency_hz: float, sample_rate: float) -> complex:
    """Exact response of grand_delay_read_ap's first-order all-pass section."""
    if sample_rate <= 0.0 or not (0.0 <= frequency_hz <= sample_rate / 2.0):
        raise ValueError("frequency must be within Nyquist")
    d = min(max(1.0 - frac, 0.002), 0.998)
    a = (1.0 - d) / (1.0 + d)
    z1 = complex(math.cos(-2.0 * math.pi * frequency_hz / sample_rate),
                 math.sin(-2.0 * math.pi * frequency_hz / sample_rate))
    return (a + z1) / (1.0 + a * z1)


def difference_filter_response(gain: float, frequency_hz: float, sample_rate: float) -> complex:
    """Response of bridge_radiated = bridge + gain * (bridge - z^-1 bridge)."""
    if sample_rate <= 0.0 or not (0.0 <= frequency_hz <= sample_rate / 2.0):
        raise ValueError("frequency must be within Nyquist")
    z1 = complex(math.cos(-2.0 * math.pi * frequency_hz / sample_rate),
                 math.sin(-2.0 * math.pi * frequency_hz / sample_rate))
    return 1.0 + gain * (1.0 - z1)


def _one_pole_lowpass_response(coefficient: float, frequency_hz: float,
                               sample_rate: float) -> complex:
    z1 = complex(math.cos(-2.0 * math.pi * frequency_hz / sample_rate),
                 math.sin(-2.0 * math.pi * frequency_hz / sample_rate))
    return coefficient / (1.0 - (1.0 - coefficient) * z1)


def _grand_dispersion_allpass_response(coefficient: float, frequency_hz: float,
                                       sample_rate: float) -> complex:
    a = min(max(coefficient, -0.72), 0.72)
    z1 = complex(math.cos(-2.0 * math.pi * frequency_hz / sample_rate),
                 math.sin(-2.0 * math.pi * frequency_hz / sample_rate))
    return (z1 - a) / (1.0 - a * z1)


def _termination_responses(base_pitch: float, frequency_hz: float,
                           config: dict[str, Any]) -> dict[str, Any]:
    s = config["string"]
    key = min(max((base_pitch - 21.0) / 87.0, 0.0), 1.0)
    damping = float(config["piano_string_damping"])
    inh = float(config["piano_inharmonicity"])
    wound = min(max((s["wound_reference_midi"] - base_pitch) /
                    s["wound_transition_width_midi"], 0.0), 1.0)
    dispersion = s["dispersion_base"] + inh * (
        s["dispersion_inharmonicity_base"] + s["dispersion_inharmonicity_key_scale"] * key)
    ag, bt = s["agraffe"], s["bridge_termination"]
    ag_lp = min(max(ag["lowpass_base"] - ag["lowpass_damping_coefficient"] * damping
                    - ag["lowpass_key_coefficient"] * key, ag["passive_min"]), ag["passive_max"])
    bt_lp = min(max(bt["lowpass_base"] - bt["lowpass_damping_coefficient"] * damping
                    - bt["lowpass_key_coefficient"] * key, bt["passive_min"]), bt["passive_max"])
    ag_hf = (ag["high_frequency_loss_base"] + ag["high_frequency_loss_damping_coefficient"] * damping
             + ag["high_frequency_loss_key_coefficient"] * key
             + ag["high_frequency_loss_wound_coefficient"] * wound)
    bt_hf = (bt["high_frequency_loss_base"] + bt["high_frequency_loss_damping_coefficient"] * damping
             + bt["high_frequency_loss_key_coefficient"] * key
             + bt["high_frequency_loss_wound_coefficient"] * wound)
    ag_blend = (1.0 - ag_hf) + ag_hf * _one_pole_lowpass_response(ag_lp, frequency_hz, 96000.0)
    bt_blend = (1.0 - bt_hf) + bt_hf * _one_pole_lowpass_response(bt_lp, frequency_hz, 96000.0)
    ag_disp = _grand_dispersion_allpass_response(dispersion * ag["dispersion_multiplier"], frequency_hz, 96000.0)
    bt_disp = _grand_dispersion_allpass_response(dispersion * bt["dispersion_multiplier"], frequency_hz, 96000.0)
    ag_response = -ag_blend * ag_disp
    bt_response = bt_blend * bt_disp
    return {
        "key": key,
        "damping": damping,
        "inharmonicitySnapshot": inh,
        "woundFactor": wound,
        "dispersionCoefficient": dispersion,
        "agraffeLowpassCoefficient": ag_lp,
        "agraffeHighFrequencyBlend": ag_hf,
        "bridgeLowpassCoefficient": bt_lp,
        "bridgeHighFrequencyBlend": bt_hf,
        "agraffeLocalPhaseDeg": math.degrees(math.atan2(ag_response.imag, ag_response.real)),
        "bridgeLocalPhaseDeg": math.degrees(math.atan2(bt_response.imag, bt_response.real)),
        "agraffeLocalMagnitude": abs(ag_response),
        "bridgeLocalMagnitude": abs(bt_response),
    }


def require_complete_ids(actual: Iterable[str], expected: Iterable[str]) -> None:
    actual_list = list(actual)
    expected_set = set(expected)
    if len(actual_list) != len(set(actual_list)):
        raise ValueError("duplicate evidence case IDs")
    actual_set = set(actual_list)
    missing = sorted(expected_set - actual_set)
    extra = sorted(actual_set - expected_set)
    if missing or extra:
        raise ValueError(f"evidence IDs incomplete: missing={missing}, extra={extra}")


def require_same_rate(*rates: int) -> int:
    if not rates or any(rate <= 0 for rate in rates) or len(set(rates)) != 1:
        raise ValueError(f"sample-rate mismatch: {rates}")
    return rates[0]


def sha256_file(path: str | Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def expected_case_ids() -> list[str]:
    pitch_ids = [f"m{midi:03d}_v{velocity:03d}"
                 for midi in EXPECTED_MATRIX_PITCHES
                 for velocity in EXPECTED_MATRIX_VELOCITIES]
    return pitch_ids + list(EXPECTED_C4_CASES)


def validate_provenance(analysis: dict[str, Any], manifest: dict[str, Any]) -> dict[str, Any]:
    if analysis.get("schemaVersion") != 2:
        raise ValueError("unexpected analysis schema")
    if analysis.get("contract") != "ISSUE7_ACOUSTIC_ATTRIBUTION_V1_APPROVED":
        raise ValueError("analysis contract mismatch")
    if analysis.get("sourceHead") != EXPECTED_SOURCE_HEAD:
        raise ValueError("source HEAD does not match the frozen capture")
    if analysis.get("productInputPin") != EXPECTED_PRODUCT_PIN:
        raise ValueError("product input pin mismatch")
    if manifest.get("status") != "COMPLETE" or manifest.get("failure") is not None:
        raise ValueError("capture manifest is incomplete")
    if manifest.get("contract") != analysis.get("contract"):
        raise ValueError("manifest contract mismatch")
    if manifest.get("source", {}).get("head") != EXPECTED_SOURCE_HEAD:
        raise ValueError("capture manifest source HEAD mismatch")
    if manifest.get("source", {}).get("productPin") != EXPECTED_PRODUCT_PIN:
        raise ValueError("capture manifest product pin mismatch")
    if manifest.get("source", {}).get("productInputDrift") != []:
        raise ValueError("capture product-input drift is not empty")
    if manifest.get("runner", {}).get("sha256") != EXPECTED_ACQUISITION_RUNNER_SHA256:
        raise ValueError("capture acquisition runner hash mismatch")
    execution = manifest.get("execution", {})
    if (execution.get("started"), execution.get("completed"), execution.get("pairedComplete")) != (60, 60, 30):
        raise ValueError("capture execution accounting mismatch")
    if manifest.get("matrix", {}).get("caseCount") != 30:
        raise ValueError("capture matrix must contain 30 cases")
    manifest_cases = manifest.get("cases", [])
    require_complete_ids([case.get("id") for case in manifest_cases], expected_case_ids())
    if [case.get("id") for case in manifest_cases] != expected_case_ids():
        raise ValueError("capture manifest case order mismatch")
    if any(case.get("status") != "COMPLETE" or case.get("parity", {}).get("status") != "PASS"
           or case.get("parity", {}).get("productionSha256") != case.get("parity", {}).get("captureSha256")
           for case in manifest_cases):
        raise ValueError("capture manifest contains an incomplete or non-parity pair")
    if analysis.get("captureManifest", {}).get("sha256") != EXPECTED_MANIFEST_SHA256:
        raise ValueError("analysis references a different capture manifest")
    if analysis.get("captureManifest", {}).get("exactPcmParity") != "30/30 included raw float32 stereo payloads bitwise equal":
        raise ValueError("capture parity is not complete")

    cases = analysis.get("pitchEstimatorAndNeighbors", {}).get("cases", [])
    ids = [case.get("case", {}).get("id") for case in cases]
    require_complete_ids(ids, expected_case_ids())
    if ids != expected_case_ids():
        raise ValueError("analysis case order mismatch")
    if analysis.get("coverage", {}).get("caseCount") != 30:
        raise ValueError("analysis coverage is incomplete")
    coverage = analysis.get("coverage", {})
    if coverage.get("missingCaseIds") or coverage.get("nonAnalyzableCaseIds") or coverage.get("excludedPairs"):
        raise ValueError("analysis lists missing cases")
    if coverage.get("includedPairIds") != expected_case_ids():
        raise ValueError("analysis included-pair order mismatch")
    if coverage.get("partialEvidence"):
        raise ValueError("partial evidence is not accepted")

    for case in cases:
        ident = case["case"]["id"]
        if ident in EXPECTED_C4_CASES:
            if case["independentSpectra"]["taps"]["transverse"]["sampleRate"] != 96000:
                raise ValueError(f"C4 internal rate mismatch: {ident}")
        else:
            taps = case["independentSpectra"]["taps"]
            require_same_rate(taps["transverse"]["sampleRate"],
                              taps["bridge_radiated"]["sampleRate"],
                              taps["dry_mix"]["sampleRate"])
            if taps["transverse"]["sampleRate"] != 96000 or taps["final"]["sampleRate"] != 48000:
                raise ValueError(f"pitch tap sample rates mismatch: {ident}")
    return {
        "sourceHead": EXPECTED_SOURCE_HEAD,
        "productInputPin": EXPECTED_PRODUCT_PIN,
        "runnerSha256": analysis.get("runnerSha256"),
        "cases": len(cases),
        "startedExecutions": execution["started"],
        "completedExecutions": execution["completed"],
        "pairedCases": execution["pairedComplete"],
        "parity": analysis["captureManifest"]["exactPcmParity"],
    }


def _case_map(analysis: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {case["case"]["id"]: case for case in analysis["pitchEstimatorAndNeighbors"]["cases"]}


def _accepted_h1(case: dict[str, Any]) -> tuple[str, list[float]]:
    h1 = case["independentSpectra"]["taps"]["transverse"]["fullWindow"]["harmonics"]["1"]
    frequencies = [peak["frequencyHz"] for peak in h1.get("peaks", []) if peak.get("accepted")]
    return h1.get("status", "UNKNOWN"), frequencies


def _preset_engine_config(document: dict[str, Any]) -> dict[str, Any]:
    preset = document.get("concert_grand")
    if not isinstance(preset, dict):
        raise ValueError("concert_grand preset not found")
    config = preset.get("engine_config")
    if not isinstance(config, dict):
        raise ValueError("concert_grand engine_config not found")
    config_with_preset_control = dict(config)
    config_with_preset_control["piano_string_unison"] = preset["piano_string_unison"]
    config_with_preset_control["piano_inharmonicity"] = preset["piano_inharmonicity"]
    config_with_preset_control["piano_string_damping"] = preset["piano_string_damping"]
    return config_with_preset_control


def _grand_lane_pitch(pitch: int, lane: int, config: dict[str, Any]) -> tuple[float, float]:
    s = config["string"]
    key = min(max(f32(f32(float(pitch) - 21.0) / 87.0), 0.0), 1.0)
    uni_raw = f32(f32(float(pitch) - s["unison_activation_start_midi"]) /
                  s["unison_activation_width_midi"])
    uni = _mul32(f32(config["piano_string_unison"]), min(max(uni_raw, 0.0), 1.0))
    cents = _mul32(
        _add32(f32(s["unison_detune_base_cents"]),
               _mul32(f32(s["unison_detune_amount"]), uni)),
        _add32(f32(s["unison_detune_key_base"]),
               _mul32(f32(s["unison_detune_key_scale"]), key)),
    )
    one_to_two = s["one_to_two_string_midi"]
    two_to_three = s["two_to_three_string_midi"]
    count = 1 if pitch < one_to_two else (2 if pitch < two_to_three else 3)
    offset = s["unison_offsets"][lane] if lane < count else 0.0
    pitch_offset = f32(_mul32(f32(offset), cents) / f32(100.0))
    lane_pitch = _add32(f32(float(pitch)), pitch_offset)
    return lane_pitch, cents


def _grand_lane_strike_position(pitch: int, lane: int, config: dict[str, Any]) -> float:
    s = config["string"]
    key = min(max(f32(f32(float(pitch) - 21.0) / 87.0), 0.0), 1.0)
    uni_raw = f32(f32(float(pitch) - s["unison_activation_start_midi"]) /
                  s["unison_activation_width_midi"])
    uni = _mul32(f32(config["piano_string_unison"]), min(max(uni_raw, 0.0), 1.0))
    strike = f32(f32(s["strike_position_bass"]) +
                 f32((f32(s["strike_position_treble"]) - f32(s["strike_position_bass"])) * key))
    strike_delta = _mul32(
        _add32(f32(s["strike_offset_base"]),
               _mul32(f32(s["strike_offset_unison_scale"]), uni)),
        f32(s["strike_offsets"][lane]),
    )
    strike = f32(strike + strike_delta)
    return min(max(strike, f32(s["strike_position_min"])), f32(s["strike_position_max"]))


def _segment_pair(pitch_hz: float, base_pitch: int, lane: int,
                  config: dict[str, Any]) -> dict[str, Any]:
    s = config["string"]
    key = min(max(f32(f32(float(base_pitch) - 21.0) / 87.0), 0.0), 1.0)
    strike = _grand_lane_strike_position(base_pitch, lane, config)
    one_way = f32(f32(96000.0 / f32(2.0 * max(pitch_hz, 8.0))) -
                  f32(s["geometric_phase_delay_samples"]))
    a_delay = f32(one_way * strike)
    b_delay = f32(one_way * f32(1.0 - strike))
    a_len, a_frac = setup_segment(a_delay)
    b_len, b_frac = setup_segment(b_delay)
    hz = pitch_hz
    ap_a = allpass_response(a_frac, hz, 96000.0)
    ap_b = allpass_response(b_frac, hz, 96000.0)
    return {
        "strikePosition": strike,
        "oneWayTargetSamples": one_way,
        "a": {"length": a_len, "fraction": a_frac},
        "b": {"length": b_len, "fraction": b_frac},
        "fractionalAllpassMagnitudeA": abs(ap_a),
        "fractionalAllpassMagnitudeB": abs(ap_b),
        "fractionalAllpassPhaseAdeg": math.degrees(math.atan2(ap_a.imag, ap_a.real)),
        "fractionalAllpassPhaseBdeg": math.degrees(math.atan2(ap_b.imag, ap_b.real)),
        "localTerminationResponses": _termination_responses(base_pitch, hz, config),
    }


def _pitch_metrics(analysis: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    cases = _case_map(analysis)
    by_pitch: dict[str, Any] = {}
    target_pitch_ids = [ident for ident in cases if ident not in EXPECTED_C4_CASES]
    for midi in EXPECTED_MATRIX_PITCHES:
        rows = []
        for velocity in EXPECTED_MATRIX_VELOCITIES:
            ident = f"m{midi:03d}_v{velocity:03d}"
            case = cases[ident]
            estimator = case["estimator"]
            h1_status, h1 = _accepted_h1(case)
            rows.append({
                "case": ident,
                "result": estimator.get("result"),
                "estimatedF0Hz": estimator.get("estimatedF0Hz"),
                "pitchErrorCents": estimator.get("pitchErrorCents"),
                "windowPitchSpreadCents": estimator.get("windowPitchSpreadCents"),
                "uncertaintyCents": estimator.get("uncertaintyCents"),
                "transverseH1Status": h1_status,
                "acceptedTransverseH1Hz": h1,
            })
        by_pitch[str(midi)] = rows

    neighbor_rows = []
    for comparison in analysis["pitchEstimatorAndNeighbors"]["comparisons"]:
        for neighbor in comparison.get("neighborComparisons", []):
            measured = neighbor.get("measuredStepCents")
            expected = neighbor.get("expectedMagnitudeCents", 100.0)
            neighbor_rows.append({
                "centerMidi": comparison["centerPitchMidi"],
                "velocity": comparison["velocityInput"],
                "neighborMidi": neighbor["pitchMidi"],
                "measuredMagnitudeCents": abs(measured) if measured is not None else None,
                "absoluteMagnitudeErrorCents": abs(abs(measured) - expected) if measured is not None else None,
                "status": neighbor.get("status"),
            })

    cases_for_grid = []
    for i in range(89001):
        pitch = f32(20.0 + i * 0.001)
        exponent = (float(pitch) - 69.0) / 12.0
        reference = 440.0 * (2.0 ** exponent)
        cases_for_grid.append((pitch, legacy_midi_hz(pitch), candidate_midi_hz(pitch), reference))
    legacy_max = max(abs(midi_frequency_error_cents(row[1], row[3])) for row in cases_for_grid)
    candidate_max = max(abs(midi_frequency_error_cents(row[2], row[3])) for row in cases_for_grid)
    nonincreasing = sum(1 for left, right in zip(cases_for_grid, cases_for_grid[1:]) if right[2] <= left[2])

    all_lane = []
    for midi in range(21, 109):
        s = config["string"]
        count = 1 if midi < s["one_to_two_string_midi"] else (2 if midi < s["two_to_three_string_midi"] else 3)
        for lane in range(count):
            lane_pitch, cents = _grand_lane_pitch(midi, lane, config)
            old_hz = legacy_midi_hz(lane_pitch)
            new_hz = candidate_midi_hz(lane_pitch)
            ref_hz = 440.0 * 2.0 ** ((float(lane_pitch) - 69.0) / 12.0)
            all_lane.append({
                "midi": midi,
                "lane": lane,
                "lanePitch": lane_pitch,
                "detuneCents": cents,
                "legacyHz": old_hz,
                "candidateHz": new_hz,
                "legacyErrorCents": midi_frequency_error_cents(old_hz, ref_hz),
                "candidateErrorCents": midi_frequency_error_cents(new_hz, ref_hz),
            })

    geometry = []
    for midi in EXPECTED_MATRIX_PITCHES:
        s = config["string"]
        count = 1 if midi < s["one_to_two_string_midi"] else (2 if midi < s["two_to_three_string_midi"] else 3)
        for lane in range(count):
            lane_pitch, cents = _grand_lane_pitch(midi, lane, config)
            row = {"midi": midi, "lane": lane, "lanePitch": lane_pitch, "detuneCents": cents}
            for name, fn in (("legacy", legacy_midi_hz), ("candidate", candidate_midi_hz)):
                hz = fn(lane_pitch)
                row[name] = {"frequencyHz": hz, **_segment_pair(hz, midi, lane, config)}
            geometry.append(row)

    lane2 = {str(midi): next(row for row in all_lane if row["midi"] == midi and row["lane"] == 2)
             for midi in (69, 81, 93, 105)}
    neighbor_errors = [row["absoluteMagnitudeErrorCents"] for row in neighbor_rows
                       if row["absoluteMagnitudeErrorCents"] is not None]
    return {
        "estimatorsByPitch": by_pitch,
        "neighborComparisons": neighbor_rows,
        "neighborErrorSummary": {
            "count": len(neighbor_errors),
            "gt8Cents": sum(error > 8.0 for error in neighbor_errors),
            "rangeCents": [min(neighbor_errors), max(neighbor_errors)] if neighbor_errors else None,
        },
        "candidateA": {
            "grid": {"minimumMidi": 20, "maximumMidi": 109, "stepSemitones": 0.001, "points": len(cases_for_grid)},
            "legacyMaxAbsoluteErrorCents": legacy_max,
            "candidateMaxAbsoluteErrorCents": candidate_max,
            "candidateNonincreasingAdjacentSteps": nonincreasing,
            "aNoteNegativeLaneExamples": lane2,
            "all88KeysLaneCount": len(all_lane),
            "all88KeysMaxLegacyErrorCents": max(abs(row["legacyErrorCents"]) for row in all_lane),
            "all88KeysMaxCandidateErrorCents": max(abs(row["candidateErrorCents"]) for row in all_lane),
            "segmentsAt96kHz": geometry,
        },
    }


def _c4_metrics(analysis: dict[str, Any]) -> dict[str, Any]:
    cases = [case for case in analysis["c4VelocityAndTapAttribution"]["cases"]]
    rows = {}
    for case in cases:
        ident = case["case"]["id"]
        force = case["contact"]["force"]
        hammer = case["contact"]["hammerForceWave"]
        timing = case["contact"]["contactFlags"]
        spectra: dict[str, Any] = {}
        for tap, tap_data in case["normalizedSpectra"].items():
            spectra[tap] = []
            for window in tap_data.get("windows", []):
                normalized = window["normalizedSpectrum"]
                spectra[tap].append({
                    "windowSeconds": window["windowSeconds"],
                    "sampleRate": window["sampleRate"],
                    "highFrequencyPowerFraction2To8kHz": normalized.get("highFrequencyPowerFraction2To8kHz"),
                    "totalPower": normalized.get("totalPower"),
                    "valid": normalized.get("valid"),
                })
        rows[ident] = {
            "velocity": case["case"]["velocityNormalized"],
            "actualRate": case["actualRate"],
            "normalizedDerivativeRms": case["normalizedDerivativeRms"],
            "hammerForce": {
                "peakAbsolute": hammer.get("contactForcePeakAbsolute"),
                "supportSeconds": hammer.get("nonzeroSupportDurationSeconds"),
                "signedImpulse": hammer.get("signedImpulse"),
                "centroidHz": hammer.get("shapeNormalizedSpectrum", {}).get("spectralCentroid0To8kHzHz"),
                "highFraction2To8kHz": hammer.get("shapeNormalizedSpectrum", {}).get("highFrequencyPowerFraction2To8kHz"),
            },
            "bridgeForceSupportSeconds": case["bridgeForceFullSupport"].get("nonzeroSupportDurationSeconds"),
            "contactFlagTimingSeconds": {
                "activeBefore": timing.get("activeBeforeDurationSeconds"),
                "activeAfter": timing.get("activeAfterDurationSeconds"),
                "resolution": timing.get("timeResolutionSeconds"),
            },
            "spectra": spectra,
        }

    contrast = {}
    soft_id, hard_id = "m060_v025", "m060_v090"
    soft, hard = rows[soft_id], rows[hard_id]
    for tap in sorted(set(soft["spectra"]) & set(hard["spectra"])):
        if len(soft["spectra"][tap]) != len(hard["spectra"][tap]):
            raise ValueError(f"C4 matched-window count differs for {tap}")
        differences = []
        power_db = []
        for left, right in zip(soft["spectra"][tap], hard["spectra"][tap]):
            require_same_rate(left["sampleRate"], right["sampleRate"])
            if left["windowSeconds"] != right["windowSeconds"]:
                raise ValueError(f"C4 window mismatch for {tap}")
            lf, rf = left["highFrequencyPowerFraction2To8kHz"], right["highFrequencyPowerFraction2To8kHz"]
            differences.append(rf - lf if lf is not None and rf is not None else None)
            lp, rp = left["totalPower"], right["totalPower"]
            power_db.append(10.0 * math.log10(rp / lp) if lp and rp and lp > 0 and rp > 0 else None)
        contrast[tap] = {"hardMinusSoftHighFraction": differences, "withinTapPowerDeltaDb": power_db}

    return {
        "status": analysis["c4VelocityAndTapAttribution"]["status"],
        "metric": analysis["c4VelocityAndTapAttribution"]["metric"],
        "cases": rows,
        "hardSoftWithinTapContrast": contrast,
        "crossTapNormalizationWarning": "Only compare hard/soft values within the same tap and matched window; cross-tap normalized fractions are not transfer gains.",
    }


def _radiation(config: dict[str, Any]) -> dict[str, Any]:
    bridge = config["bridge"]
    key_values = []
    for midi in range(21, 109):
        key = (midi - 21.0) / 87.0
        derivative_values = []
        for velocity in (0.25, 0.55, 0.90):
            gain = ((bridge["radiation_diff_base_bass"] * (1.0 - key) +
                     bridge["radiation_diff_base_treble"] * key)
                    + bridge["radiation_diff_velocity2"] * velocity ** 2
                    - bridge["radiation_diff_key_velocity3"] * key * velocity ** 3)
            dg_dv = (2.0 * bridge["radiation_diff_velocity2"] * velocity
                     - 3.0 * bridge["radiation_diff_key_velocity3"] * key * velocity ** 2)
            derivative_values.append({"velocity": velocity, "gain": gain, "dgDv": dg_dv})
        key_values.append({"midi": midi, "key": key, "values": derivative_values})

    spot = {}
    for midi, name in ((60, "C4"), (105, "A7")):
        key = (midi - 21.0) / 87.0
        rows = []
        for velocity in (0.25, 0.55, 0.90):
            base = (bridge["radiation_diff_base_bass"] * (1.0 - key) +
                    bridge["radiation_diff_base_treble"] * key)
            g_current = base + bridge["radiation_diff_velocity2"] * velocity ** 2 - bridge["radiation_diff_key_velocity3"] * key * velocity ** 3
            g_ablation = base + bridge["radiation_diff_velocity2"] * velocity ** 2
            rows.append({
                "velocity": velocity,
                "currentGain": g_current,
                "ablationGain": g_ablation,
                "currentDgDv": 2.0 * bridge["radiation_diff_velocity2"] * velocity - 3.0 * bridge["radiation_diff_key_velocity3"] * key * velocity ** 2,
                "ablationDgDv": 2.0 * bridge["radiation_diff_velocity2"] * velocity,
                "magnitudes": {
                    str(freq): {
                        "current": abs(difference_filter_response(g_current, freq, 96000.0)),
                        "ablation": abs(difference_filter_response(g_ablation, freq, 96000.0)),
                    }
                    for freq in (2000.0, 4000.0, 8000.0)
                },
            })
        spot[name] = rows
    high_velocity_derivatives = [row["values"][2]["dgDv"] for row in key_values]
    return {
        "sourceCoefficients": {
            "bass": bridge["radiation_diff_base_bass"],
            "treble": bridge["radiation_diff_base_treble"],
            "velocity2": bridge["radiation_diff_velocity2"],
            "keyVelocity3": bridge["radiation_diff_key_velocity3"],
        },
        "highVelocityDerivativeAcross88Keys": {
            "negativeKeyCount": sum(value < 0.0 for value in high_velocity_derivatives),
            "minimum": min(high_velocity_derivatives),
            "maximum": max(high_velocity_derivatives),
        },
        "spotChecks": spot,
        "ablation": "Set radiation_diff_key_velocity3 from 3 to 0; static comparison only, not a proven correction.",
        "all88Keys": key_values,
        "limitations": "This is the local first-difference filter only. Dry mix uses unshaped bridge and soundboard/sympathetic feedback is coupled; values are not whole-engine transfer gains.",
    }


def analyze(analysis: dict[str, Any], manifest: dict[str, Any], preset_document: dict[str, Any]) -> dict[str, Any]:
    provenance = validate_provenance(analysis, manifest)
    config = _preset_engine_config(preset_document)
    return {
        "provenance": provenance,
        "pitch": _pitch_metrics(analysis, config),
        "c4": _c4_metrics(analysis),
        "radiation": _radiation(config),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--analysis", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--preset", required=True, type=Path)
    args = parser.parse_args()
    analysis_hash, analysis_bytes = sha256_file(args.analysis)
    manifest_hash, manifest_bytes = sha256_file(args.manifest)
    if analysis_hash != EXPECTED_ANALYSIS_SHA256 or manifest_hash != EXPECTED_MANIFEST_SHA256:
        raise SystemExit("frozen input SHA-256 mismatch")
    analysis = json.loads(args.analysis.read_text(encoding="utf-8"))
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    preset_document = json.loads(args.preset.read_text(encoding="utf-8"))
    result = analyze(analysis, manifest, preset_document)
    result["provenance"]["analysisSha256"] = analysis_hash
    result["provenance"]["analysisBytes"] = analysis_bytes
    result["provenance"]["manifestSha256"] = manifest_hash
    result["provenance"]["manifestBytes"] = manifest_bytes
    preset_hash, preset_bytes = sha256_file(args.preset)
    result["provenance"]["presetSha256"] = preset_hash
    result["provenance"]["presetBytes"] = preset_bytes
    print(json.dumps(result, indent=2, sort_keys=True, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
