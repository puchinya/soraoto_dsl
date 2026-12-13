#!/usr/bin/env python3
"""Zero-audio bounds for the proposed Issue #7 hybrid representation.

This enumerates the current four-segment geometry and full-order B=0 modal
work across the approved design matrix. CPU times are explicitly a linear
projection from the already-recorded lower-bound benchmark, never a rerun or
acceptance result. Dispersion phase qualification is a separate analytic-fit
gate and is not claimed here.
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[6]
PRESETS = ROOT / "wasm/plugins/dsp/super-synth/presets.json"
EXPECTED_PRESETS_SHA256 = "df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba"
HOST_RATES = (44_100, 48_000, 96_000, 192_000)
OVERSAMPLING = (1, 2, 4)
PITCHES = range(21, 109)
VOICES = 32
HOST_BLOCK_FRAMES = 128
GRAND_SEG_MAX = 4096
GRAND_SEG_MIN = 2
MAX_SEGMENT_SAMPLES = GRAND_SEG_MAX - 2
B_REFERENCE_SNAPSHOT = 0.06597007256584347
MEASURED_REFERENCE = {
    "native": {"p90_ms": 8.468, "updates_per_block": 1501 * 32 * 128 * 2},
    "wasm_simd128": {"p90_ms": 7.425, "updates_per_block": 1501 * 32 * 128 * 2},
}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def midi_hz(pitch: float) -> float:
    return 440.0 * 2.0 ** ((pitch - 69.0) / 12.0)


def interp(xs: list[float], ys: list[float], value: float) -> float:
    if value <= xs[0]:
        return ys[0]
    for i in range(1, len(xs)):
        if value <= xs[i]:
            t = (value - xs[i - 1]) / (xs[i] - xs[i - 1])
            return ys[i - 1] + t * (ys[i] - ys[i - 1])
    return ys[-1]


def mode_count(f1: float, b: float, cutoff: float) -> int:
    count = 0
    while True:
        n = count + 1
        frequency = n * f1 * math.sqrt((1.0 + b * n * n) / (1.0 + b))
        if not frequency < cutoff:
            return count
        count += 1


def nearest_rank_p90_projection(updates: int, backend: str) -> float:
    measured = MEASURED_REFERENCE[backend]
    return measured["p90_ms"] * updates / measured["updates_per_block"]


def ceil_like_grand_setup_segment(delay: float) -> int:
    base = math.floor(delay)
    return base + (1 if base < delay else 0)


def lane_count(profile: dict, pitch: int) -> int:
    string = profile["string"]
    if pitch < string["one_to_two_string_midi"]:
        return 1
    if pitch < string["two_to_three_string_midi"]:
        return 2
    return 3


def pitch_lanes(profile: dict, pitch: int, max_unison: float) -> list[tuple[float, float]]:
    string = profile["string"]
    key = clamp((pitch - 21.0) / 87.0, 0.0, 1.0)
    strike = string["strike_position_bass"] + (
        string["strike_position_treble"] - string["strike_position_bass"]
    ) * key
    unison = max_unison * clamp(
        (pitch - string["unison_activation_start_midi"])
        / string["unison_activation_width_midi"],
        0.0,
        1.0,
    )
    cents = (
        string["unison_detune_base_cents"] + string["unison_detune_amount"] * unison
    ) * (string["unison_detune_key_base"] + string["unison_detune_key_scale"] * key)
    count = lane_count(profile, pitch)
    result = []
    for lane in range(count):
        frequency = midi_hz(pitch + string["unison_offsets"][lane] * cents / 100.0)
        lane_strike = clamp(
            strike
            + (string["strike_offset_base"] + string["strike_offset_unison_scale"] * unison)
            * string["strike_offsets"][lane],
            string["strike_position_min"],
            string["strike_position_max"],
        )
        result.append((frequency, lane_strike))
    return result


def waveguide_pitch_is_feasible(profile: dict, pitch: int, fs: int) -> tuple[bool, int]:
    maximum_required = 0
    geometric_delay = profile["string"]["geometric_phase_delay_samples"]
    for frequency, strike in pitch_lanes(profile, pitch, max_unison=1.0):
        one_way = fs / (2.0 * frequency) - geometric_delay
        for delay in (one_way * strike, one_way * (1.0 - strike)):
            raw_segment = ceil_like_grand_setup_segment(delay)
            maximum_required = max(maximum_required, raw_segment)
            if not GRAND_SEG_MIN <= raw_segment <= MAX_SEGMENT_SAMPLES:
                return False, maximum_required
    return True, maximum_required


def contiguous_intervals(values: list[int]) -> list[list[int]]:
    if not values:
        return []
    intervals: list[list[int]] = []
    start = previous = values[0]
    for value in values[1:]:
        if value != previous + 1:
            intervals.append([start, previous])
            start = value
        previous = value
    intervals.append([start, previous])
    return intervals


def main() -> int:
    presets_bytes = PRESETS.read_bytes()
    actual_sha = sha256(presets_bytes)
    if actual_sha != EXPECTED_PRESETS_SHA256:
        raise SystemExit(f"pinned rev5 presets SHA mismatch: {actual_sha}")
    config = json.loads(presets_bytes)["concert_grand"]["engine_config"]
    if config["revision"] != 5:
        raise SystemExit(f"expected rev5 profile, got {config['revision']}")
    string = config["string"]
    b_max_factor = 1.0 / B_REFERENCE_SNAPSHOT
    rows = []
    for host in HOST_RATES:
        for oversampling in OVERSAMPLING:
            fs = host * oversampling
            feasible_pitches = []
            for pitch in PITCHES:
                feasible, segment = waveguide_pitch_is_feasible(config, pitch, fs)
                if feasible:
                    feasible_pitches.append(pitch)
            modal_rows = []
            for pitch in PITCHES:
                f1, _ = min(pitch_lanes(config, pitch, max_unison=1.0), key=lambda item: item[0])
                b_profile = interp(
                    [float(x) for x in string["reference_pitches"]],
                    [float(x) for x in string["inharmonicity_b"]],
                    float(pitch),
                )
                cutoff = 0.43 * fs
                count_b0 = mode_count(f1, 0.0, cutoff)
                count_bmax = mode_count(f1, b_profile * b_max_factor, cutoff)
                updates_b0 = count_b0 * lane_count(config, pitch) * VOICES * HOST_BLOCK_FRAMES * oversampling
                modal_rows.append({
                    "midi": pitch,
                    "lowest_lane_f1_hz": f1,
                    "profile_b": b_profile,
                    "legal_b_max": b_profile * b_max_factor,
                    "b0_modes_per_lane": count_b0,
                    "bmax_modes_per_lane": count_bmax,
                    "active_string_lanes": lane_count(config, pitch),
                    "b0_mode_updates_per_block": updates_b0,
                    "b0_two_float_state_bytes_per_active_voice_lower_bound": count_b0 * lane_count(config, pitch) * 2 * 4,
                    "bmax_two_float_state_bytes_per_active_voice_lower_bound": count_bmax * lane_count(config, pitch) * 2 * 4,
                    "native_p90_linear_projection_ms": nearest_rank_p90_projection(updates_b0, "native"),
                    "wasm_simd128_p90_linear_projection_ms": nearest_rank_p90_projection(updates_b0, "wasm_simd128"),
                })
            low_prefix = []
            for split in range(21, 109):
                if all(waveguide_pitch_is_feasible(config, pitch, fs)[0] for pitch in range(21, split + 1)):
                    low_prefix.append(split)
            # Require a nonempty low waveguide band and a nonempty high modal
            # band. The projection is a screening bound, not measured CPU.
            projected_splits = []
            split_failures = []
            split_resource_screen = []
            deadline_ms = 1000.0 * HOST_BLOCK_FRAMES / host
            for split in range(21, 108):
                low_geometry = [(pitch, *waveguide_pitch_is_feasible(config, pitch, fs))
                                for pitch in range(21, split + 1)]
                low_bad = [pitch for pitch, feasible, _ in low_geometry if not feasible]
                low_required = max((required for _, _, required in low_geometry), default=0)
                low_ring_capacity = (1 << (int(low_required) - 1).bit_length()) if low_required > 0 else 0
                low_ring_bytes = 4 * 3 * VOICES * low_ring_capacity * 4
                high_rows = [row for row in modal_rows if row["midi"] > split]
                high_b0_state_bytes = max((row["b0_two_float_state_bytes_per_active_voice_lower_bound"]
                                           for row in high_rows), default=0) * VOICES
                high_bmax_state_bytes = max((row["bmax_two_float_state_bytes_per_active_voice_lower_bound"]
                                             for row in high_rows), default=0) * VOICES
                high_bad = [row["midi"] for row in modal_rows if row["midi"] > split and (
                    row["native_p90_linear_projection_ms"] > deadline_ms
                    or row["wasm_simd128_p90_linear_projection_ms"] > deadline_ms
                )]
                split_resource_screen.append({
                    "split_after_midi": split,
                    "waveguide_geometry_feasible_with_current_cap": not low_bad,
                    "low_waveguide_largest_required_segment_samples": low_required,
                    "low_waveguide_power_of_two_ring_capacity_per_segment": low_ring_capacity,
                    "low_waveguide_fixed_ring_bytes_for_four_paths_three_lanes_32_slots": low_ring_bytes,
                    "high_modal_b0_two_float_state_bytes_32_voice_lower_bound": high_b0_state_bytes,
                    "high_modal_bmax_two_float_state_bytes_32_voice_lower_bound": high_bmax_state_bytes,
                    "combined_b0_state_and_ring_bytes_lower_bound": low_ring_bytes + high_b0_state_bytes,
                    "combined_bmax_state_and_ring_bytes_lower_bound": low_ring_bytes + high_bmax_state_bytes,
                    "modal_storage_excludes_coefficients_board_contacts_and_voice_runtime": True,
                    "highest_modal_b0_update_p90_projection_ms": max((row["native_p90_linear_projection_ms"]
                        for row in high_rows), default=0.0),
                    "highest_modal_wasm_b0_update_p90_projection_ms": max((row["wasm_simd128_p90_linear_projection_ms"]
                        for row in high_rows), default=0.0),
                    "modal_cpu_projection_within_deadline": not high_bad,
                })
                if not low_bad and not high_bad:
                    projected_splits.append(split)
                elif split in (21, 64, 83, 96, 107):
                    split_failures.append({"split_after_midi": split,
                                           "lowest_waveguide_infeasible_midi": low_bad[0] if low_bad else None,
                                           "lowest_modal_projection_over_deadline_midi": high_bad[0] if high_bad else None})
            rows.append({
                "host_rate_hz": host,
                "oversampling": oversampling,
                "internal_rate_hz": fs,
                "waveguide_feasible_pitch_intervals_with_current_segment_cap": contiguous_intervals(feasible_pitches),
                "largest_low_register_waveguide_prefix_split": max(low_prefix) if low_prefix else None,
                "geometry_and_cpu_projection_plausible_splits_not_phase_qualified": projected_splits,
                "candidate_split_resource_screen": split_resource_screen,
                "selected_split": None,
                "sampled_split_failure_causes": split_failures,
                "deadline_per_host_block_ms": deadline_ms,
                "split_disposition": "NO QUALIFIED SPLIT: phase realization has not passed its analytic 15-cent gate",
                "modal_pitch_work_and_storage": modal_rows,
                "modal_key_samples": [modal_rows[i - 21] for i in (21, 36, 48, 60, 72, 84, 96, 108)],
            })
    # Exact maximum segment length over every required rate, pitch and active lane.
    max_delay = 0.0
    max_case = None
    for host in HOST_RATES:
        for oversampling in OVERSAMPLING:
            fs = host * oversampling
            for pitch in PITCHES:
                for lane, (frequency, strike) in enumerate(pitch_lanes(config, pitch, 1.0)):
                    one_way = fs / (2.0 * frequency) - string["geometric_phase_delay_samples"]
                    for segment, delay in (("hammer_to_agraffe", one_way * strike), ("hammer_to_bridge", one_way * (1.0 - strike))):
                        required = ceil_like_grand_setup_segment(delay)
                        if required > max_delay:
                            max_delay = required
                            max_case = {"host_rate_hz": host, "oversampling": oversampling, "midi": pitch,
                                        "lane": lane, "segment": segment, "fractional_delay_samples": delay,
                                        "required_segment_samples": required}
    ring_samples_per_segment = 1 << (int(max_delay) - 1).bit_length()
    split_sets = [set(row["geometry_and_cpu_projection_plausible_splits_not_phase_qualified"])
                  for row in rows]
    common_projection_splits = sorted(set.intersection(*split_sets)) if split_sets else []
    report = {
        "title": "Issue #7 v3 hybrid representation feasibility bounds",
        "pinned_rev5_presets_sha256": actual_sha,
        "source_geometry": {
            "segment_min_samples": GRAND_SEG_MIN,
            "current_segment_max_samples": MAX_SEGMENT_SAMPLES,
            "source_constants": {"GRAND_SEG_MAX": GRAND_SEG_MAX, "MAX_VOICES": VOICES},
            "one_way_delay_samples": "Fs_internal/(2*lane_f1)-geometric_phase_delay_samples",
            "strike_geometry_source": "wasm/plugins/dsp/super-synth/src/plugin.c::prepare_grand_strings; rev5 strike/unison fields",
        },
        "required_matrix": [{"host_rate_hz": h, "oversampling": o, "internal_rate_hz": h * o}
                            for h in HOST_RATES for o in OVERSAMPLING],
        "rows": rows,
        "b0_worst_case_required_waveguide_segment": max_case,
        "power_of_two_segment_capacity_candidate": ring_samples_per_segment,
        "fixed_ring_memory_bytes_for_four_paths_three_lanes_32_slots": 4 * 3 * 32 * ring_samples_per_segment * 4,
        "existing_fixed_ring_memory_bytes": 4 * 3 * 32 * GRAND_SEG_MAX * 4,
        "common_geometry_and_cpu_projection_split_across_all_12_rate_factor_pairs": common_projection_splits,
        "cpu_projection_reference": {
            "source_report": "docs/design/plugins/dsp/super-synth/physical-model-v3-cpu-report-7666774143.json",
            "native_p90_ms": MEASURED_REFERENCE["native"]["p90_ms"],
            "wasm_simd128_p90_ms": MEASURED_REFERENCE["wasm_simd128"]["p90_ms"],
            "reference_mode_updates_per_block": MEASURED_REFERENCE["native"]["updates_per_block"],
            "status": "linear extrapolation only; not a benchmark, not independently validated, not an acceptance result",
        },
        "phase_qualification": {
            "status": "NOT QUALIFIED",
            "reason": "The current engine-9 allpass coefficients were not synthesized against the analytical stiff-string propagation target across the required domain.",
            "target": "Let f0=f1/sqrt(1+B), c=2*L*f0, and kappa=(EI/mu)=B*c^2*L^2/pi^2. Solve omega^2=c^2*k^2+kappa*k^4 for k(omega), set x=k*L/pi, and target one-way phase lag k*L=pi*x; fixed-boundary roots satisfy k(f_n)*L=n*pi. At B=0, x=f/f0.",
        },
        "candidate_split_disposition": "No two-band low-waveguide/high-full-order-modal split is qualified by current geometry, phase, and first-order CPU bounds. This does not prove every optimized passive compressed realization impossible.",
        "modal_storage_method": "Two-float recurrence state lower bound per retained modal DOF, using the lowest lane frequency and multiplying by active lane count and 32 voices; excludes modal coefficients, board/contact state, allocator padding, and other plugin state. Candidate split rows include low-waveguide ring allocation for four paths and three lanes across all 32 slots.",
        "not_run": ["no CPU benchmark rerun", "no production runtime", "no audio render", "no profile migration", "no phase-gate relaxation"],
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
