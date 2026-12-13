#!/usr/bin/env python3
"""Zero-audio feasibility fixture for the Issue #7 v3 review response.

This reads the immutable rev5 factory preset and checks candidate mode counts,
the proposed rate-prewarp board residue range, and a small assembled
string/board/sympathetic linear system against an independent dense solve.
It does not execute or modify plugin code and does not render audio.
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[6]
PRESETS = ROOT / "wasm/plugins/dsp/super-synth/presets.json"
EXPECTED_PRESETS_SHA256 = "df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba"
INHARMONICITY_REFERENCE = 0.06597007256584347
VOICE_MAX = 32
MODE_COEFFICIENT_FLOATS = 9
MODE_STATE_FLOATS = 2
LANES_PER_VOICE = 3
VOICE_HEADER_FLOATS = 13
FIXED_BOARD_FLOATS = 288
FIXED_SYMPATHETIC_FLOATS = 1936
FIXED_CONTACT_SCRATCH_FLOATS = 304


def fail(message: str) -> None:
    raise SystemExit(message)


def interp(xs: list[float], ys: list[float], x: float) -> float:
    if x <= xs[0]:
        return ys[0]
    for i in range(len(xs) - 1):
        if x <= xs[i + 1]:
            t = (x - xs[i]) / (xs[i + 1] - xs[i])
            return ys[i] + (ys[i + 1] - ys[i]) * t
    return ys[-1]


def mode_frequency(f1: float, b: float, n: int) -> float:
    return n * f1 * math.sqrt((1.0 + b * n * n) / (1.0 + b))


def mode_count(f1: float, b: float, cutoff: float) -> int:
    if f1 <= 0.0 or cutoff <= 0.0:
        return 0
    ratio = cutoff / f1
    if b <= 0.0:
        n = max(0, math.ceil(ratio) - 1)
    else:
        y = (math.sqrt(1.0 + 4.0 * b * (1.0 + b) * ratio * ratio) - 1.0) / (2.0 * b)
        n = max(0, math.ceil(math.sqrt(y)) - 1)
    # Correct the closed-form estimate against the normative strict inequality.
    while mode_frequency(f1, b, n + 1) < cutoff:
        n += 1
    while n > 0 and mode_frequency(f1, b, n) >= cutoff:
        n -= 1
    return n


def vec_norm_inf(a: list[float]) -> float:
    return max((abs(x) for x in a), default=0.0)


def zeros(rows: int, cols: int | None = None) -> list[list[float]]:
    return [[0.0 for _ in range(cols if cols is not None else rows)] for _ in range(rows)]


def transpose(a: list[list[float]]) -> list[list[float]]:
    return [list(row) for row in zip(*a)]


def matmul(a: list[list[float]], b: list[list[float]]) -> list[list[float]]:
    bt = transpose(b)
    return [[sum(x * y for x, y in zip(row, col)) for col in bt] for row in a]


def matvec(a: list[list[float]], x: list[float]) -> list[float]:
    return [sum(v * q for v, q in zip(row, x)) for row in a]


def solve(a: list[list[float]], b: list[float]) -> list[float]:
    """Independent partial-pivot Gaussian elimination on a copied system."""
    n = len(b)
    m = [list(a[i]) + [b[i]] for i in range(n)]
    for k in range(n):
        pivot = max(range(k, n), key=lambda i: abs(m[i][k]))
        if abs(m[pivot][k]) <= 1.0e-14:
            raise ArithmeticError("singular fixture matrix")
        m[k], m[pivot] = m[pivot], m[k]
        scale = m[k][k]
        for j in range(k, n + 1):
            m[k][j] /= scale
        for i in range(k + 1, n):
            factor = m[i][k]
            for j in range(k, n + 1):
                m[i][j] -= factor * m[k][j]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = m[i][n] - sum(m[i][j] * x[j] for j in range(i + 1, n))
    return x


def cholesky_ok(a: list[list[float]]) -> bool:
    n = len(a)
    l = zeros(n)
    for i in range(n):
        for j in range(i + 1):
            value = a[i][j] - sum(l[i][k] * l[j][k] for k in range(j))
            if i == j:
                if value <= 0.0:
                    return False
                l[i][j] = math.sqrt(value)
            else:
                l[i][j] = value / l[j][j]
    return True


def positive_semidefinite_ok(a: list[list[float]], relative_tolerance: float = 1.0e-10) -> bool:
    n = len(a)
    scale = max(1.0, max((abs(value) for row in a for value in row), default=0.0))
    tolerance = relative_tolerance * scale
    if any(abs(a[i][j] - a[j][i]) > tolerance for i in range(n) for j in range(n)):
        return False
    l = zeros(n)
    for i in range(n):
        pivot = a[i][i] - sum(l[i][k] * l[i][k] for k in range(i))
        if pivot < -tolerance:
            return False
        if pivot <= tolerance:
            for j in range(i + 1, n):
                residual = a[j][i] - sum(l[j][k] * l[i][k] for k in range(i))
                if abs(residual) > tolerance:
                    return False
                l[j][i] = 0.0
            continue
        l[i][i] = math.sqrt(pivot)
        for j in range(i + 1, n):
            residual = a[j][i] - sum(l[j][k] * l[i][k] for k in range(i))
            l[j][i] = residual / l[i][i]
    return True


def mode_inventory(profile: dict) -> tuple[list[dict], dict]:
    string = profile["string"]
    refs = [float(x) for x in string["reference_pitches"]]
    b_values = [float(x) for x in string["inharmonicity_b"]]
    one_to_two = float(string["one_to_two_string_midi"])
    two_to_three = float(string["two_to_three_string_midi"])
    unison_start = float(string["unison_activation_start_midi"])
    unison_width = float(string["unison_activation_width_midi"])
    detune_base = float(string["unison_detune_base_cents"])
    detune_amount = float(string["unison_detune_amount"])
    detune_key_base = float(string["unison_detune_key_base"])
    detune_key_scale = float(string["unison_detune_key_scale"])
    offsets = [float(x) for x in string["unison_offsets"]]

    host_min, host_max = 8001, 192000  # Bounded accounting envelope, not an approved support policy.
    oversampling = (1, 2, 4)
    internal_max = host_max * max(oversampling)
    fc_min = 0.43 * host_min
    fc_max = 0.43 * internal_max
    core_cutoff = 0.43 * 48000 * 2
    canonical_rates = (44100, 48000, 96000, 192000)
    rate_keys = [f"{host}x{factor}" for host in canonical_rates for factor in oversampling] + [f"{host_min}x1"]
    reported_rate_configs = [(host, factor) for host in canonical_rates for factor in oversampling] + [(host_min, 1)]
    table: list[dict] = []
    max_packed_modes_per_voice = 0
    max_modes_per_voice_by_rate = {key: 0 for key in rate_keys}
    for midi in range(21, 109):
        count = 1 if midi < one_to_two else (2 if midi < two_to_three else 3)
        lane_rows = []
        packed_by_unison = [0, 0]
        packed_by_rate_unison = {key: [0, 0] for key in rate_keys}
        for lane in range(count):
            results = []
            for endpoint_index, unison in enumerate((0.0, 1.0)):
                activation = max(0.0, min(1.0, (midi - unison_start) / unison_width))
                uni = unison * activation
                key = max(0.0, min(1.0, (midi - 21.0) / 87.0))
                cents = (detune_base + detune_amount * uni) * (detune_key_base + detune_key_scale * key)
                lane_pitch = midi + offsets[lane] * cents / 100.0
                f1 = 440.0 * 2.0 ** ((lane_pitch - 69.0) / 12.0)
                profile_b = interp(refs, b_values, lane_pitch)
                b_max = profile_b / INHARMONICITY_REFERENCE
                n_high = mode_count(f1, 0.0, fc_max)
                rate_counts = {
                    f"{host}x{factor}": {
                        "cutoff_hz": 0.43 * host * factor,
                        "B0": mode_count(f1, 0.0, 0.43 * host * factor),
                        "Bmax": mode_count(f1, b_max, 0.43 * host * factor),
                    }
                    for host, factor in reported_rate_configs
                }
                packed_by_unison[endpoint_index] += n_high
                for key, counts in rate_counts.items():
                    packed_by_rate_unison[key][endpoint_index] += counts["B0"]
                results.append({
                    "unison": unison,
                    "lane_pitch_midi": lane_pitch,
                    "f1_hz": f1,
                    "profile_B_at_reference_snapshot": profile_b,
                    "B_max_public_control": b_max,
                    "mode_count_B0_at_max_cutoff": n_high,
                    "mode_count_Bmax_at_max_cutoff": mode_count(f1, b_max, fc_max),
                    "mode_count_B0_at_48k_host_x2_core": mode_count(f1, 0.0, core_cutoff),
                    "mode_counts_by_host_rate_and_oversampling": rate_counts,
                })
            max_n = max(r["mode_count_B0_at_max_cutoff"] for r in results)
            lane_rows.append({"lane": lane, "unison_endpoints": results, "max_mode_count_across_legal_unison_at_B0_max_cutoff": max_n})
        max_voice_slots = max(packed_by_unison)
        max_packed_modes_per_voice = max(max_packed_modes_per_voice, max_voice_slots)
        for key, endpoints in packed_by_rate_unison.items():
            max_modes_per_voice_by_rate[key] = max(max_modes_per_voice_by_rate[key], *endpoints)
        table.append({"midi": midi, "active_lanes": count, "lanes": lane_rows,
                      "packed_B0_mode_slots_per_voice_by_unison_endpoint_at_max_rate": packed_by_unison,
                      "max_packed_B0_mode_slots_per_voice_by_rate": {key: max(endpoints) for key, endpoints in packed_by_rate_unison.items()}})

    selected = []
    for midi in (21, 60, 69, 84, 108):
        b = interp(refs, b_values, float(midi))
        f1 = 440.0 * 2.0 ** ((midi - 69.0) / 12.0)
        selected.append({
            "midi": midi,
            "f1_hz_lane0": f1,
            "B_reference_snapshot": b,
            "host48k_x2_cutoff_hz": core_cutoff,
            "host48k_x2_mode_count_B0": mode_count(f1, 0.0, core_cutoff),
            "host48k_x2_mode_count_profile_B": mode_count(f1, b, core_cutoff),
            "host192k_x1_cutoff_hz": 82560.0,
            "host192k_x1_mode_count_B0": mode_count(f1, 0.0, 82560.0),
            "host192k_x1_mode_count_profile_B": mode_count(f1, b, 82560.0),
            "host192k_x4_cutoff_hz": 0.43 * 192000 * 4,
            "host192k_x4_mode_count_B0": mode_count(f1, 0.0, 0.43 * 192000 * 4),
            "host192k_x4_mode_count_Bmax": mode_count(f1, b / INHARMONICITY_REFERENCE, 0.43 * 192000 * 4),
        })

    max_per_lane = max(lane["max_mode_count_across_legal_unison_at_B0_max_cutoff"] for row in table for lane in row["lanes"])
    # Packed fixed storage reserves only the maximum legal combined lane count per voice.
    modal_floats = VOICE_MAX * max_packed_modes_per_voice * (MODE_STATE_FLOATS + MODE_COEFFICIENT_FLOATS)
    header_floats = VOICE_MAX * VOICE_HEADER_FLOATS
    fixed_floats = FIXED_BOARD_FLOATS + FIXED_SYMPATHETIC_FLOATS + FIXED_CONTACT_SCRATCH_FLOATS
    total_bytes = (modal_floats + header_floats + fixed_floats) * 4
    max_rate_slots = max(max_modes_per_voice_by_rate.values())
    max_rate_witness = next(row for row in table if row["max_packed_B0_mode_slots_per_voice_by_rate"]["192000x4"] == max_rate_slots)
    work = {}
    for host in canonical_rates:
        for factor in oversampling:
            key = f"{host}x{factor}"
            slots = max_modes_per_voice_by_rate[key]
            rate_work = slots * VOICE_MAX * host * factor
            work[key] = {
                "max_packed_modes_per_voice_per_sample": slots,
                "max_witness_midi": max(row["midi"] for row in table if row["max_packed_B0_mode_slots_per_voice_by_rate"][key] == slots),
                "internal_hz": host * factor,
                "mode_lane_updates_per_second": rate_work,
                "four_lane_SIMD_vector_updates_per_second": math.ceil(slots / 4) * VOICE_MAX * host * factor,
            }
    return table, {
        "bounded_accounting_envelope_not_approved_support_policy": {"host_integer_hz": [host_min, host_max], "oversampling": list(oversampling), "internal_integer_hz_max": internal_max, "canonical_test_rates_hz": list(canonical_rates), "source_accepts_rates_above_envelope_but_they_are_unbounded_here": True},
        "cutoff_rule_hz": "0.43 * Fs_internal (preserves the earlier modal gate; no host-Nyquist truncation)",
        "minimum_candidate_cutoff_hz": fc_min,
        "maximum_candidate_cutoff_hz": fc_max,
        "minimum_rate_endpoint_example": {"midi": 108, "lane": 0, "host_hz": host_min, "oversampling": 1, "B": 0.0,
                                           "f1_hz": 440.0 * 2.0 ** ((108.0 - 69.0) / 12.0),
                                           "cutoff_hz": fc_min,
                                           "mode_count": mode_count(440.0 * 2.0 ** ((108.0 - 69.0) / 12.0), 0.0, fc_min),
                                           "fundamental_exceeds_cutoff": 440.0 * 2.0 ** ((108.0 - 69.0) / 12.0) >= fc_min},
        "strict_mode_condition": "f_n < cutoff; no fixed mode cap",
        "maximum_mode_count_per_lane": max_per_lane,
        "maximum_mode_count_witness": {"midi": max_rate_witness["midi"], "B": 0.0, "f1_hz": 440.0 * 2.0 ** ((max_rate_witness["midi"] - 69.0) / 12.0), "cutoff_hz": fc_max, "N": max_per_lane, "active_strings": max_rate_witness["active_lanes"]},
        "maximum_packed_modes_per_voice": max_packed_modes_per_voice,
        "packed_storage_rule": "one fixed preallocated pool sized as 32 * max_over_88_keys_and_unison(sum_lane_N); no runtime allocation",
        "32_voice_static_float_capacity": {"modal_floats": modal_floats, "voice_header_floats": header_floats, "board_sympathetic_solver_floats": fixed_floats, "total_bytes": total_bytes, "budget_32_MiB_bytes": 32 * 1024 * 1024, "remaining_bytes": 32 * 1024 * 1024 - total_bytes},
        "active_mode_work_by_host_rate_and_oversampling": work,
        "selected_reference_rows": selected,
        "per_key_inventory": table,
    }


def board_projection(profile: dict) -> dict:
    sb = profile["soundboard"]
    feedback_scale = [float(x) for x in sb["feedback_scale"]]
    size_scales = [float(sb["size_scale_min"]), float(sb["size_scale_max"])]
    rows = []
    alpha_min, alpha_max = math.inf, -math.inf
    c_max = -math.inf
    r_min, r_max = math.inf, -math.inf
    c_witness = None
    r_witness = None
    kept_min, kept_max = math.inf, -math.inf
    omega_c_min, omega_c_max = math.inf, -math.inf

    host_min, host_max = 8001, 192000
    factors = (1, 2, 4)
    for index, mode in enumerate(sb["modes"], start=1):
        w = [float(mode[k]) for k in ("zone_b", "zone_m", "zone_t")]
        r = [float(mode[k]) * feedback_scale[z] for z, k in enumerate(("feedback_b", "feedback_m", "feedback_t"))]
        den = sum(x * x for x in w)
        alpha = max(0.0, sum(x * y for x, y in zip(w, r)) / den) if den > 0.0 else 0.0
        alpha_min, alpha_max = min(alpha_min, alpha), max(alpha_max, alpha)
        base_f = float(mode["frequency_hz"])
        for size_scale in size_scales:
            f = base_f * size_scale
            # For fixed f, Fs*tan(pi*f/Fs) decreases as Fs increases.
            # The smallest integer host rate that retains this mode for each
            # oversampling factor bounds the maximum prewarped coupling.
            candidate_rates = []
            for os_factor in factors:
                host = max(host_min, math.floor(f / (0.43 * os_factor)) + 1)
                internal = host * os_factor
                if host <= host_max and f < 0.43 * internal:
                    candidate_rates.append((internal, host, os_factor))
                if f < 0.43 * host_max * os_factor:
                    candidate_rates.append((host_max * os_factor, host_max, os_factor))
            for internal, host, os_factor in candidate_rates:
                omega_c = 2.0 * internal * math.tan(math.pi * f / internal)
                omega_c_min = min(omega_c_min, omega_c)
                omega_c_max = max(omega_c_max, omega_c)
                c = [math.sqrt(alpha * omega_c) * x for x in w]
                for zone, cv in enumerate(c):
                    if abs(cv) > c_max:
                        c_max = abs(cv)
                        c_witness = {"mode": index, "zone": zone, "host_hz": host, "oversampling": os_factor, "internal_hz": internal, "size_scale": size_scale, "frequency_hz": f, "c": cv}
                for row_zone, x in enumerate(c):
                    for col_zone, y in enumerate(c):
                        rv = x * y
                        if abs(rv) > r_max:
                            r_max = abs(rv)
                            r_witness = {"mode": index, "host_hz": host, "oversampling": os_factor, "internal_hz": internal, "size_scale": size_scale, "row_zone": row_zone, "col_zone": col_zone, "residue": rv}
        rows.append({"mode": index, "alpha": alpha, "base_frequency_hz": float(mode["frequency_hz"]), "q": float(mode["q"]), "zero_residue": alpha == 0.0 or den == 0.0})

    for host in (host_min, host_max):
        for os_factor in factors:
            internal = host * os_factor
            cutoff = 0.43 * internal
            retained = sum(float(mode["frequency_hz"]) * max(size_scales) < cutoff for mode in sb["modes"])
            kept_min = min(kept_min, retained)
            kept_max = max(kept_max, retained)
    # The candidate cutoff is monotone in host/internal rate, so the two rate
    # endpoints give the exact retained-count range over its integer domain.

    return {
        "source": "wasm/plugins/dsp/super-synth/presets.json engine_config revision 5",
        "prewarp": "omega_c = 2 Fs_internal tan(pi f / Fs_internal)",
        "bounded_accounting_envelope_not_approved_support_policy": {"host_integer_hz": [host_min, host_max], "oversampling": list(factors), "internal_integer_hz_max": host_max * max(factors), "source_accepts_rates_above_envelope_but_they_are_unbounded_here": True},
        "alpha_range_unchanged": [alpha_min, alpha_max],
        "prewarped_omega_c_rad_s_range_for_retained_modes": [omega_c_min, omega_c_max],
        "prewarped_c_component_abs_range": [0.0, c_max],
        "prewarped_rank_one_residue_entry_abs_range": [0.0, r_max],
        "retained_mode_count_range_at_size_max": [kept_min, kept_max],
        "zero_residue_modes": [row["mode"] for row in rows if row["zero_residue"]],
        "c_max_witness": c_witness,
        "residue_max_witness": r_witness,
        "per_mode_alpha": rows,
    }


def build_fixture(profile: dict) -> dict:
    hammer = profile["hammer"]
    compression_scale = float(hammer["compression_scale"])
    compression_cap = float(hammer["compression_max_normalized"])
    hard_stiffness = float(hammer["force_scale"]) * float(hammer["stiffness_hard"])
    soft_stiffness = float(hammer["force_scale"]) * float(hammer["stiffness_soft"])
    hard_loss = float(hammer["contact_loss_hard"])
    soft_loss = float(hammer["contact_loss_soft"])
    hard_launch_velocity = (float(hammer["initial_velocity_base"]) + float(hammer["initial_velocity_velocity_scale"])) * (
        float(hammer["initial_velocity_hardness_base"]) + float(hammer["initial_velocity_hardness_scale"])
    )
    soft_launch_velocity = (float(hammer["initial_velocity_base"]) + float(hammer["initial_velocity_velocity_scale"])) * float(hammer["initial_velocity_hardness_base"])
    voices, lanes, modes = 2, 3, 2
    board_n = 3
    idx = 0
    string_idx: list[list[list[int]]] = []
    for _voice in range(voices):
        by_lane = []
        for _lane in range(lanes):
            by_lane.append([idx, idx + 1])
            idx += modes
        string_idx.append(by_lane)
    symp_idx = idx
    idx += 1
    hammer_idx = [idx, idx + 1]
    idx += 2
    board_idx = list(range(idx, idx + board_n))
    size = idx + board_n
    mass, stiff, damp = zeros(size), zeros(size), zeros(size)

    for z in range(board_n):
        mass[board_idx[z]][board_idx[z]] = 1.0 + 0.25 * z
        stiff[board_idx[z]][board_idx[z]] = 8000.0 + 1700.0 * z
        damp[board_idx[z]][board_idx[z]] = 0.7 + 0.1 * z
    for voice in range(voices):
        midi = (40.0, 60.0)[voice]
        key = (midi - 21.0) / 87.0
        if midi < 45:
            zone = [0.24, 0.68, 0.08]
        else:
            zone = [0.02, 0.32, 0.66]
        zsum = sum(zone)
        zone = [x / zsum for x in zone]
        for lane in range(lanes):
            mu = 0.7 + 0.12 * lane + 0.04 * voice
            length = 0.9 + 0.05 * lane
            f1 = 32.0 * (1.0 + 0.015 * voice + 0.01 * lane)
            wave_speed = 2.0 * length * f1
            tension = mu * wave_speed * wave_speed
            mass_lift = mu * length / 3.0
            for z in range(board_n):
                for zz in range(board_n):
                    mass[board_idx[z]][board_idx[zz]] += mass_lift * zone[z] * zone[zz]
                    stiff[board_idx[z]][board_idx[zz]] += tension / length * zone[z] * zone[zz]
            for mode in range(modes):
                mi = mu * length / 2.0
                f = f1 * (mode + 1)
                omega = 2.0 * math.pi * f
                qi = string_idx[voice][lane][mode]
                mass[qi][qi] += mi
                stiff[qi][qi] += mi * omega * omega
                damp[qi][qi] += 2.0 * mi * omega / (18.0 + mode)
                cross = mu * length * ((-1.0) ** mode) / ((mode + 1) * math.pi)
                for z in range(board_n):
                    mass[qi][board_idx[z]] += cross * zone[z]
                    mass[board_idx[z]][qi] += cross * zone[z]
    mass[symp_idx][symp_idx] = 0.18
    stiff[symp_idx][symp_idx] = 0.18 * (2.0 * math.pi * 53.0) ** 2
    damp[symp_idx][symp_idx] = 0.4
    for h in hammer_idx:
        mass[h][h] = float(hammer["mass_hard"])

    # A passive board/sympathetic relative-velocity damper is PSD by construction.
    port = [0.0] * size
    port[symp_idx] = 1.0
    for z, weight in enumerate((0.1, 0.35, 0.55)):
        port[board_idx[z]] = -weight
    for i in range(size):
        for j in range(size):
            damp[i][j] += 0.23 * port[i] * port[j]

    contacts = zeros(size, voices)
    impedances = (1.0, 0.965, 1.035)
    weights = [x / sum(impedances) for x in impedances]
    strike_positions = (0.159, 0.126)
    for voice in range(voices):
        for lane in range(lanes):
            for mode in range(modes):
                contacts[string_idx[voice][lane][mode]][voice] = -weights[lane] * math.sin((mode + 1) * math.pi * strike_positions[voice])
            zone = (0.24, 0.68, 0.08) if voice == 0 else (0.02, 0.32, 0.66)
            for z in range(board_n):
                contacts[board_idx[z]][voice] -= weights[lane] * strike_positions[voice] * zone[z]
        contacts[hammer_idx[voice]][voice] = 1.0

    dt = 1.0 / 96000.0
    a = zeros(size)
    for i in range(size):
        for j in range(size):
            a[i][j] = 2.0 * mass[i][j] / dt + damp[i][j] + 0.5 * dt * stiff[i][j]
    if not (cholesky_ok(mass) and positive_semidefinite_ok(stiff) and positive_semidefinite_ok(damp) and cholesky_ok(a)):
        raise ArithmeticError("assembled M must be SPD, K/D PSD, and midpoint A SPD")

    q0 = [((i % 5) - 2) * 2.0e-5 for i in range(size)]
    v0 = [((i % 7) - 3) * 0.03 for i in range(size)]
    rhs = [2.0 * x / dt - y for x, y in zip(matvec(mass, v0), matvec(stiff, q0))]
    external = [((i % 4) - 1.5) * 0.04 for i in range(size)]
    rhs = [x + y for x, y in zip(rhs, external)]
    contact_force = [0.13, 0.09]
    cforce = matvec(contacts, contact_force)
    rhs = [x - y for x, y in zip(rhs, cforce)]
    v_full = solve(a, rhs)

    # Independent block Gaussian elimination with the shared three-coordinate
    # board as the only reduced block. All strings, hammers, and sympathetic DOFs
    # remain in the eliminated local block.
    local = [i for i in range(size) if i not in board_idx]
    bb = board_idx
    all_idx = local + bb
    ap = [[a[i][j] for j in all_idx] for i in all_idx]
    bp = [rhs[i] for i in all_idx]
    nl, nb = len(local), len(bb)
    allinva_bl = []
    allinva_rhs = solve([row[:nl] for row in ap[:nl]], bp[:nl])
    for col in range(nb):
        allinva_bl.append(solve([row[:nl] for row in ap[:nl]], [ap[i][nl + col] for i in range(nl)]))
    schur = zeros(nb)
    reduced_rhs = [bp[nl + i] - sum(ap[nl + i][j] * allinva_rhs[j] for j in range(nl)) for i in range(nb)]
    for i in range(nb):
        for j in range(nb):
            schur[i][j] = ap[nl + i][nl + j] - sum(ap[nl + i][k] * allinva_bl[j][k] for k in range(nl))
    vb = solve(schur, reduced_rhs)
    vl = [allinva_rhs[i] - sum(allinva_bl[j][i] * vb[j] for j in range(nb)) for i in range(nl)]
    v_schur = [0.0] * size
    for i, q in enumerate(local):
        v_schur[q] = vl[i]
    for i, q in enumerate(bb):
        v_schur[q] = vb[i]

    vm = v_full
    q1 = [x + dt * y for x, y in zip(q0, vm)]
    v1 = [2.0 * x - y for x, y in zip(vm, v0)]
    e0 = 0.5 * (sum(x * y for x, y in zip(v0, matvec(mass, v0))) + sum(x * y for x, y in zip(q0, matvec(stiff, q0))))
    e1 = 0.5 * (sum(x * y for x, y in zip(v1, matvec(mass, v1))) + sum(x * y for x, y in zip(q1, matvec(stiff, q1))))
    applied = [x - y for x, y in zip(external, cforce)]
    expected_delta = dt * (sum(x * y for x, y in zip(vm, applied)) - sum(x * y for x, y in zip(vm, matvec(damp, vm))))
    energy_residual = (e1 - e0) - expected_delta

    # Contact mobility is reciprocal and nonnegative for the assembled SPD A.
    ac = []
    for col in range(voices):
        ac.append(solve(a, [contacts[i][col] for i in range(size)]))
    w = [[sum(contacts[i][r] * ac[c][i] for i in range(size)) for c in range(voices)] for r in range(voices)]
    sym_residual = max(abs(w[i][j] - w[j][i]) for i in range(voices) for j in range(voices))
    positive_quadratics = []
    for test in ((1.0, 0.0), (0.0, 1.0), (1.0, -0.7)):
        wt = matvec(w, list(test))
        positive_quadratics.append(sum(x * y for x, y in zip(test, wt)))

    contact_fixtures = []
    for name, p, stiffness_k, loss, gaps, launch_velocity in (
        ("simultaneous_max_hardness_and_velocity", 4.0, hard_stiffness, hard_loss, (0.0, 0.0), (hard_launch_velocity, hard_launch_velocity)),
        ("simultaneous_softness_endpoint", 2.0, soft_stiffness, soft_loss, (0.0, 0.0), (soft_launch_velocity, soft_launch_velocity)),
        ("separation_signed_secant", 2.0, soft_stiffness, soft_loss, (1.0e-5, 1.2e-5), (-soft_launch_velocity, -soft_launch_velocity)),
        ("new_strike_after_separation", 4.0, hard_stiffness, hard_loss, (0.0, 0.0), (hard_launch_velocity, hard_launch_velocity)),
    ):
        q_contact = [0.0] * size
        v_contact = [0.0] * size
        for voice, speed in enumerate(launch_velocity):
            v_contact[hammer_idx[voice]] = speed
        rhs_contact = [2.0 * x / dt for x in matvec(mass, v_contact)]
        contact_fixtures.append(run_contact_fixture(
            name, p, stiffness_k, compression_cap, compression_scale, loss, gaps, dt, a, mass, stiff, damp,
            contacts, rhs_contact, v_contact, q_contact,
        ))

    return {
        "fixture_dimensions": {"string_modes": voices * lanes * modes, "board_coordinates": board_n, "sympathetic_modes": 1, "hammers": voices, "total_dofs": size},
        "midpoint_recurrence": "A=2M/dt + D + dt*K/2; rhs=2M*v0/dt-K*q0+F; q1=q0+dt*v_mid; v1=2*v_mid-v0",
        "mass_spd": True,
        "stiffness_psd": True,
        "damping_psd": True,
        "midpoint_matrix_spd": True,
        "max_abs_full_vs_board_schur_velocity": max(abs(x - y) for x, y in zip(v_full, v_schur)),
        "max_abs_full_vs_board_schur_scaled": max(abs(x - y) for x, y in zip(v_full, v_schur)) / max(1.0, vec_norm_inf(v_full)),
        "energy_balance_residual_abs": abs(energy_residual),
        "energy_balance_residual_scale": max(1.0e-12, abs(e0) + abs(e1) + abs(expected_delta)),
        "contact_port_mobility": w,
        "contact_port_reciprocity_residual_abs": sym_residual,
        "contact_port_mobility_quadratic_forms": positive_quadratics,
        "contact_law_profile_parameters": {
            "rev5_hardness_endpoint": {"felt_exponent": 4, "stiffness_scale": hard_stiffness, "compression_scale": compression_scale, "compression_cap_normalized": compression_cap, "contact_loss": hard_loss, "hammer_mass": float(hammer["mass_hard"]), "full_velocity_and_hardness_launch": hard_launch_velocity},
            "rev5_softness_endpoint": {"felt_exponent": 2, "stiffness_scale": soft_stiffness, "compression_scale": compression_scale, "compression_cap_normalized": compression_cap, "contact_loss": soft_loss, "full_velocity_launch": soft_launch_velocity},
        },
        "joint_contact_fixtures": contact_fixtures,
        "fixture_scope": "linear assembled recurrence, board Schur complement, reciprocal contact mobility, energy identity, and a small nonlinear two-contact dense-versus-Schur fixture; not the production runtime or the 32-contact worst case",
    }


def contact_potential(d: float, exponent: float, stiffness: float, cap: float, scale: float) -> float:
    q = max(d, 0.0) / scale
    if q <= cap:
        return scale * stiffness * q ** (exponent + 1.0) / (exponent + 1.0)
    u_cap = scale * stiffness * cap ** (exponent + 1.0) / (exponent + 1.0)
    f_cap = stiffness * cap ** exponent
    return u_cap + f_cap * (d - scale * cap)


def contact_force_law(d0: float, d1: float, r: float, exponent: float, stiffness: float, cap: float, scale: float, loss: float, dt: float) -> tuple[float, float, float]:
    u0 = contact_potential(d0, exponent, stiffness, cap, scale)
    u1 = contact_potential(d1, exponent, stiffness, cap, scale)
    if abs(d1 - d0) <= 1.0e-14:
        x = min(max(d1 / scale, 0.0), cap)
        g = stiffness * x ** exponent
        dg_dd1 = exponent * stiffness * x ** (exponent - 1.0) / scale if 0.0 < x < cap else 0.0
    else:
        delta = d1 - d0
        g = (u1 - u0) / delta
        x1 = max(d1 / scale, 0.0)
        derivative = stiffness * min(x1, cap) ** exponent
        if x1 > cap:
            derivative = stiffness * cap ** exponent
        dg_dd1 = (derivative * delta - (u1 - u0)) / (delta * delta)
    raw_loss = 1.0 + loss * r
    if raw_loss <= 0.0:
        l_value, dl_dr = 0.0, 0.0
    elif raw_loss >= 1.8:
        l_value, dl_dr = 1.8, 0.0
    else:
        l_value, dl_dr = raw_loss, loss
    return g * l_value, g, dg_dd1 * l_value * dt + g * dl_dr


def run_contact_fixture(name: str, exponent: float, stiffness: float, cap: float, compression_scale: float, loss: float, gaps: tuple[float, float], dt: float,
                        a: list[list[float]], mass: list[list[float]], stiff: list[list[float]], damp: list[list[float]],
                        contacts: list[list[float]], rhs: list[float], v0: list[float], q0: list[float]) -> dict:
    n = len(rhs)
    nc = len(gaps)
    bound = 1.8 * stiffness * cap ** exponent
    ccols = [[contacts[i][j] for i in range(n)] for j in range(nc)]
    vfree = solve(a, rhs)
    rfree = [sum(contacts[i][j] * vfree[i] for i in range(n)) for j in range(nc)]
    acols = [solve(a, col) for col in ccols]
    mobility = [[sum(contacts[i][r] * acols[c][i] for i in range(n)) for c in range(nc)] for r in range(nc)]

    def evaluate(force: list[float], dense: bool) -> tuple[list[float], list[float], list[float], list[float], list[float]]:
        if dense:
            force_port = matvec(contacts, force)
            velocity = solve(a, [x - y for x, y in zip(rhs, force_port)])
            rel = [sum(contacts[i][j] * velocity[i] for i in range(n)) for j in range(nc)]
        else:
            rel = [rfree[i] - sum(mobility[i][j] * force[j] for j in range(nc)) for i in range(nc)]
            velocity = [vfree[i] - sum(acols[j][i] * force[j] for j in range(nc)) for i in range(n)]
        d1 = [gaps[i] + dt * rel[i] for i in range(nc)]
        target, elastic, slope = [], [], []
        for i in range(nc):
            value, base, deriv = contact_force_law(gaps[i], d1[i], rel[i], exponent, stiffness, cap, compression_scale, loss, dt)
            # Inactive contacts stay force-free until an explicit new strike.
            # The dissipative multiplier is bounded by [0, 1.8], so this is
            # also the exact frozen force bracket for the saturated felt law.
            unclamped = value
            value = min(max(value, 0.0), bound)
            if unclamped <= 0.0 or unclamped >= bound:
                deriv = 0.0
            if gaps[i] <= 0.0 and rel[i] <= 0.0:
                value, base, deriv = 0.0, 0.0, 0.0
            target.append(value)
            elastic.append(base)
            slope.append(deriv)
        residual = [force[i] - target[i] for i in range(nc)]
        return velocity, rel, d1, target, elastic, slope, residual

    def newton(dense: bool) -> tuple[list[float], list[float], list[float], list[float], int, float]:
        force = [0.0] * nc
        for iteration in range(9):
            velocity, rel, d1, target, elastic, slope, residual = evaluate(force, dense)
            scale = max(1.0, bound)
            norm = vec_norm_inf(residual) / scale
            if norm <= 1.0e-12:
                return force, velocity, rel, d1, iteration, norm
            jac = zeros(nc)
            for i in range(nc):
                for j in range(nc):
                    jac[i][j] = (1.0 if i == j else 0.0) + slope[i] * mobility[i][j]
            step = solve(jac, [-x for x in residual])
            old_norm = vec_norm_inf(residual)
            accepted = False
            scale_step = 1.0
            for _line in range(20):
                candidate = [max(0.0, min(bound, force[i] + scale_step * step[i])) for i in range(nc)]
                candidate_residual = evaluate(candidate, dense)[-1]
                if vec_norm_inf(candidate_residual) < old_norm:
                    force = candidate
                    accepted = True
                    break
                scale_step *= 0.5
            if not accepted:
                raise ArithmeticError(f"{name}: safeguarded Newton line search failed ({'dense' if dense else 'Schur'})")
        raise ArithmeticError(f"{name}: joint contact failed its 8-iteration bound")

    dense = newton(True)
    reduced = newton(False)
    force, velocity, rel, d1, iters, scaled_residual = dense
    reduced_force, reduced_velocity, reduced_rel, reduced_d1, reduced_iters, reduced_residual = reduced
    _v, _r, _d1, _target, elastic, _slope, _residual = evaluate(force, True)
    max_force_delta = max(abs(x - y) for x, y in zip(force, reduced_force))
    if max_force_delta > 1.0e-7 or max(abs(x - y) for x, y in zip(velocity, reduced_velocity)) > 1.0e-9:
        raise ArithmeticError(f"{name}: dense and Schur contact roots disagree")

    vm = velocity
    v1 = [2.0 * x - y for x, y in zip(vm, v0)]
    q1 = [q0[i] + dt * vm[i] for i in range(n)]
    energy0 = 0.5 * (sum(x * y for x, y in zip(v0, matvec(mass, v0))) + sum(x * y for x, y in zip(q0, matvec(stiff, q0))))
    energy1 = 0.5 * (sum(x * y for x, y in zip(v1, matvec(mass, v1))) + sum(x * y for x, y in zip(q1, matvec(stiff, q1))))
    u0 = sum(contact_potential(gaps[i], exponent, stiffness, cap, compression_scale) for i in range(nc))
    u1 = sum(contact_potential(d1[i], exponent, stiffness, cap, compression_scale) for i in range(nc))
    diss_damping = dt * sum(vm[i] * x for i, x in enumerate(matvec(damp, vm)))
    diss_contact = dt * sum((force[i] - elastic[i]) * rel[i] for i in range(nc))
    residual_energy = (energy1 - energy0) + (u1 - u0) + diss_damping + diss_contact
    return {
        "case": name,
        "felt_exponent": exponent,
        "force_bracket": [0.0, bound],
        "active_set": "projected Newton with clamped target and force; bounded residual-decreasing line search",
        "dense_newton_iterations": iters,
        "schur_newton_iterations": reduced_iters,
        "scaled_force_residual": scaled_residual,
        "schur_scaled_force_residual": reduced_residual,
        "max_abs_dense_vs_schur_force": max_force_delta,
        "initial_signed_gaps": list(gaps),
        "final_signed_gaps": d1,
        "final_relative_velocities": rel,
        "forces": force,
        "separated_this_sample": [d1[i] <= 0.0 and rel[i] <= 0.0 for i in range(nc)],
        "energy_balance_residual_abs": abs(residual_energy),
        "energy_balance_residual_scaled": abs(residual_energy) / max(1.0e-12, abs(energy0) + abs(energy1) + abs(u1 - u0) + diss_damping + abs(diss_contact)),
        "contact_dissipation_nonnegative": diss_contact >= -1.0e-12,
        "recontact_policy": "v2 inactive contact does not integrate/recontact; a new strike initializes a fresh contact",
    }


def add_rank_one(matrix: list[list[float]], vector: list[float], scale: float) -> None:
    for i in range(len(vector)):
        for j in range(len(vector)):
            matrix[i][j] += scale * vector[i] * vector[j]


def build_modal_board_fixture(profile: dict, internal: float = 96000.0, include_matrices: bool = False) -> dict:
    """Compare the 24 physical board modal coordinates with a three-port Woodbury solve."""
    sb = profile["soundboard"]
    host_hz = 48000  # Keep the host fixed while comparing x2 and x4 coefficient sets.
    oversampling = int(internal / host_hz)
    size_amount = 1.0
    size_scale = float(sb["size_scale_min"]) + size_amount * (float(sb["size_scale_max"]) - float(sb["size_scale_min"]))
    feedback_scale = [float(x) for x in sb["feedback_scale"]]
    board_modes = sb["modes"]
    c_sb = zeros(3, len(board_modes))
    board_rows = []
    for j, mode in enumerate(board_modes):
        u = [float(mode[key]) for key in ("zone_b", "zone_m", "zone_t")]
        r = [float(mode[key]) * feedback_scale[z] for z, key in enumerate(("feedback_b", "feedback_m", "feedback_t"))]
        den = sum(x * x for x in u)
        alpha = max(0.0, sum(x * y for x, y in zip(u, r)) / den) if den > 0.0 else 0.0
        f = float(mode["frequency_hz"]) * size_scale
        if not (0.0 < f < 0.43 * internal):
            raise ArithmeticError(f"board modal fixture frequency is outside the retained core band: {j + 1} / {f}")
        omega = 2.0 * math.pi * f
        omega_c = 2.0 * internal * math.tan(math.pi * f / internal)
        for z in range(3):
            c_sb[z][j] = math.sqrt(alpha * omega_c) * u[z]
        board_rows.append({"mode": j + 1, "frequency_hz": f, "omega_c": omega_c,
                           "q": float(mode["q"]), "alpha": alpha,
                           "zero_residue": alpha == 0.0 or den == 0.0})

    # Three simultaneous active lanes, each with two fixed-interface modes.
    lane_zones = ((0.72, 0.21, 0.07), (0.28, 0.61, 0.11), (0.04, 0.31, 0.65))
    impedances = (1.0, 0.965, 1.035)
    midi = 60.0
    f1 = 440.0 * 2.0 ** ((midi - 69.0) / 12.0)
    string = profile["string"]
    b = interp([float(x) for x in string["reference_pitches"]],
               [float(x) for x in string["inharmonicity_b"]], midi)
    f0 = f1 / math.sqrt(1.0 + b)
    length = 1.0
    local_n = 8  # six string modes, one hammer, one sympathetic oscillator
    board_n = len(board_modes)
    size = local_n + board_n
    board_start = local_n
    mass, stiff, damp = zeros(size), zeros(size), zeros(size)
    port_g = zeros(local_n, 3)
    port_h = zeros(3)
    dt = 1.0 / internal

    # Mass-normalized board modes; microphone-derived residues only set C_sb.
    board_a = []
    for j, row in enumerate(board_rows):
        mass[board_start + j][board_start + j] = 1.0
        stiff[board_start + j][board_start + j] = row["omega_c"] ** 2
        damp[board_start + j][board_start + j] = 2.0 * row["omega_c"] / max(0.55, row["q"])
        board_a.append(2.0 / dt + damp[board_start + j][board_start + j] + 0.5 * dt * stiff[board_start + j][board_start + j])

    for lane, zone in enumerate(lane_zones):
        z_i = impedances[lane]
        wave_speed = 2.0 * length * f0
        mu = z_i / wave_speed
        tension = mu * wave_speed * wave_speed
        ei = b * tension * length * length / (math.pi * math.pi)
        p = [sum(c_sb[z][j] * zone[z] for z in range(3)) for j in range(board_n)]
        for n in (1, 2):
            idx = lane * 2 + (n - 1)
            fn = mode_frequency(f1, b, n)
            omega = 2.0 * math.pi * fn
            omega_c = 2.0 * internal * math.tan(math.pi * fn / internal)
            m_n = mu * length / 2.0
            k_physical = tension * n * n * math.pi * math.pi / (2.0 * length) + ei * n ** 4 * math.pi ** 4 / (2.0 * length ** 3)
            k_discrete = m_n * omega_c * omega_c
            mass[idx][idx] = m_n
            stiff[idx][idx] = k_discrete
            damp[idx][idx] = 2.0 * m_n * omega / (18.0 + n)
            cross = mu * length * ((-1.0) ** (n + 1)) / (n * math.pi)
            for j in range(board_n):
                board_idx = board_start + j
                mass[idx][board_idx] += cross * p[j]
                mass[board_idx][idx] += cross * p[j]
            for j in range(board_n):
                for k in range(board_n):
                    mass[board_start + j][board_start + k] += mu * length / 3.0 * p[j] * p[k]
                    stiff[board_start + j][board_start + k] += tension / length * p[j] * p[k]
            for z in range(3):
                port_g[idx][z] += 2.0 * cross / dt * zone[z]
            add_rank_one(port_h, list(zone), 2.0 / dt * mu * length / 3.0 + 0.5 * dt * tension / length)
            # Keep the physical continuum diagonal as an explicit consistency check.
            if abs(k_physical - m_n * omega * omega) > 1.0e-8 * max(1.0, k_physical):
                raise ArithmeticError("normalized L=1 string matrix does not reproduce its target mode")

    hammer_idx = 6
    symp_idx = 7
    mass[hammer_idx][hammer_idx] = float(profile["hammer"]["mass_hard"])
    symp_mass = 0.18
    symp_omega = 2.0 * math.pi * 53.0
    mass[symp_idx][symp_idx] = symp_mass
    stiff[symp_idx][symp_idx] = symp_mass * symp_omega * symp_omega
    damp[symp_idx][symp_idx] = 0.4
    symp_zone = (0.1, 0.35, 0.55)
    gamma = 0.23
    for z in range(3):
        port_g[symp_idx][z] -= gamma * symp_zone[z]
    add_rank_one(port_h, list(symp_zone), gamma)
    symp_p = [sum(c_sb[z][j] * symp_zone[z] for z in range(3)) for j in range(board_n)]
    damp[symp_idx][symp_idx] += gamma
    for j in range(board_n):
        board_idx = board_start + j
        damp[symp_idx][board_idx] -= gamma * symp_p[j]
        damp[board_idx][symp_idx] -= gamma * symp_p[j]
        for k in range(board_n):
            damp[board_idx][board_start + k] += gamma * symp_p[j] * symp_p[k]

    a = zeros(size)
    for i in range(size):
        for j in range(size):
            a[i][j] = 2.0 * mass[i][j] / dt + damp[i][j] + 0.5 * dt * stiff[i][j]
    if not (cholesky_ok(mass) and positive_semidefinite_ok(stiff) and positive_semidefinite_ok(damp) and cholesky_ok(a)):
        raise ArithmeticError("24-mode board fixture must have SPD M/A and PSD K/D")

    # Check the full matrix has exactly the declared rank-three shared-port structure.
    local_a = [row[:local_n] for row in a[:local_n]]
    board_a_mat = zeros(board_n)
    for j in range(board_n):
        board_a_mat[j][j] = board_a[j]
    g_c = matmul(port_g, c_sb)
    max_cross_residual = max(abs(a[i][board_start + j] - g_c[i][j]) for i in range(local_n) for j in range(board_n))
    c_t_h_c = matmul(matmul(transpose(c_sb), port_h), c_sb)
    max_board_residual = max(abs((a[board_start + i][board_start + j] - board_a_mat[i][j]) - c_t_h_c[i][j])
                             for i in range(board_n) for j in range(board_n))
    if max(max_cross_residual, max_board_residual) > 1.0e-8:
        raise ArithmeticError("24-mode board matrix is not represented by the common three-port coupling")

    rhs = [((i % 7) - 3) * 0.031 for i in range(size)]
    dense = solve(a, rhs)
    rhs_local, rhs_board = rhs[:local_n], rhs[board_start:]
    local_free = solve(local_a, rhs_local)
    local_g = [solve(local_a, [port_g[i][z] for i in range(local_n)]) for z in range(3)]
    s3 = zeros(3)
    for i in range(3):
        for j in range(3):
            s3[i][j] = port_h[i][j] - sum(port_g[k][i] * local_g[j][k] for k in range(local_n))
    board_rhs = [rhs_board[j] - sum(c_sb[z][j] * sum(port_g[i][z] * local_free[i] for i in range(local_n)) for z in range(3))
                 for j in range(board_n)]
    x0 = [board_rhs[j] / board_a[j] for j in range(board_n)]
    t3 = zeros(3)
    for i in range(3):
        for j in range(3):
            t3[i][j] = sum(c_sb[i][k] * c_sb[j][k] / board_a[k] for k in range(board_n))
    s3_t3 = matmul(s3, t3)
    woodbury = [[(1.0 if i == j else 0.0) + s3_t3[i][j] for j in range(3)] for i in range(3)]
    c_x0 = [sum(c_sb[z][j] * x0[j] for j in range(board_n)) for z in range(3)]
    s_c_x0 = matvec(s3, c_x0)
    y = solve(woodbury, s_c_x0)
    board_state = [x0[j] - sum(c_sb[z][j] * y[z] for z in range(3)) / board_a[j] for j in range(board_n)]
    c_x = [sum(c_sb[z][j] * board_state[j] for j in range(board_n)) for z in range(3)]
    local_state = [local_free[i] - sum(local_g[z][i] * c_x[z] for z in range(3)) for i in range(local_n)]
    reduced = local_state + board_state
    scaled_error = max(abs(x - y) for x, y in zip(dense, reduced)) / max(1.0, vec_norm_inf(dense))

    q0 = [((i % 5) - 2) * 1.0e-6 for i in range(size)]
    v0 = [((i % 7) - 3) * 0.01 for i in range(size)]
    external = [((i % 4) - 1.5) * 0.005 for i in range(size)]
    rhs_step = [x - y + z for x, y, z in zip([2.0 * v / dt for v in matvec(mass, v0)], matvec(stiff, q0), external)]
    vmid = solve(a, rhs_step)
    q1 = [q0[i] + dt * vmid[i] for i in range(size)]
    v1 = [2.0 * vmid[i] - v0[i] for i in range(size)]
    e0 = 0.5 * (sum(x * y for x, y in zip(v0, matvec(mass, v0))) + sum(x * y for x, y in zip(q0, matvec(stiff, q0))))
    e1 = 0.5 * (sum(x * y for x, y in zip(v1, matvec(mass, v1))) + sum(x * y for x, y in zip(q1, matvec(stiff, q1))))
    expected = dt * (sum(x * y for x, y in zip(vmid, external)) - sum(x * y for x, y in zip(vmid, matvec(damp, vmid))))
    energy_residual = (e1 - e0) - expected
    port_transfer = matmul(matmul(c_sb, [[1.0 / board_a[j] if i == j else 0.0 for j in range(board_n)] for i in range(board_n)]), transpose(c_sb))
    port_transfer_symmetry = max(abs(port_transfer[i][j] - port_transfer[j][i]) for i in range(3) for j in range(3))
    port_transfer_quadratics = [sum(x * y for x, y in zip(test, matvec(port_transfer, test)))
                                for test in ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0), (1.0, -0.7, 0.3))]
    if port_transfer_symmetry > 1.0e-10 or min(port_transfer_quadratics) < -1.0e-12:
        raise ArithmeticError("prewarped three-port board transfer is not reciprocal and positive semidefinite")
    result = {
        "host_hz": host_hz,
        "internal_hz": int(internal),
        "oversampling": oversampling,
        "board_size_scale": size_scale,
        "board_modal_coordinates": board_n,
        "zone_ports": 3,
        "local_coordinates": local_n,
        "full_dofs": size,
        "zero_residue_board_modes": [row["mode"] for row in board_rows if row["zero_residue"]],
        "mass_spd": True,
        "stiffness_psd": True,
        "damping_psd": True,
        "midpoint_matrix_spd": True,
        "max_abs_local_to_board_rank3_reconstruction": max_cross_residual,
        "max_abs_board_block_rank3_reconstruction": max_board_residual,
        "max_abs_dense_vs_woodbury_velocity_scaled": scaled_error,
        "max_abs_prewarped_port_transfer_symmetry": port_transfer_symmetry,
        "prewarped_port_transfer_quadratic_forms": port_transfer_quadratics,
        "energy_identity_residual_abs": abs(energy_residual),
        "projection_columns_use_identical_displacement_velocity_force_map": True,
        "fixture_scope": f"synthetic L=1 three-lane physical string/lifting matrix at {internal:g} Hz internal rate coupled to 24 mass-normalized board modal coordinates; dense solve compared with the exact three-zone Woodbury reaction solve",
    }
    if include_matrices:
        result["_transition_matrices"] = {"mass": mass, "stiffness": stiff}
    return result


def build_rate_transition_fixture(profile: dict, old_fixture: dict) -> dict:
    new_fixture = build_modal_board_fixture(profile, internal=192000.0, include_matrices=True)
    old_m = old_fixture.pop("_transition_matrices")
    new_m = new_fixture.pop("_transition_matrices")
    mass_old, stiff_old = old_m["mass"], old_m["stiffness"]
    mass_new, stiff_new = new_m["mass"], new_m["stiffness"]
    if len(mass_old) != len(mass_new):
        raise ArithmeticError("x2/x4 rate fixtures have different mechanical state dimensions")
    n = len(mass_old)
    q = [((i % 5) - 2) * 1.0e-6 for i in range(n)]
    v = [((i % 7) - 3) * 0.01 for i in range(n)]

    def energy(mass_matrix: list[list[float]], stiffness_matrix: list[list[float]]) -> float:
        return 0.5 * (sum(x * y for x, y in zip(v, matvec(mass_matrix, v)))
                      + sum(x * y for x, y in zip(q, matvec(stiffness_matrix, q)))
                      )

    energy_old = energy(mass_old, stiff_old)
    energy_retained = energy(mass_new, stiff_new)
    matrix_delta = 0.5 * sum(v[i] * sum((mass_new[i][j] - mass_old[i][j]) * v[j] for j in range(n))
                              + q[i] * sum((stiff_new[i][j] - stiff_old[i][j]) * q[j] for j in range(n))
                              for i in range(n))
    # Candidate policy clears the complete engine-9 network before installing
    # the rate-specific matrices; the previous energy is recorded as discarded.
    post_clear_energy = 0.0
    discarded_energy = energy_old
    ledger_residual = post_clear_energy + discarded_energy - energy_old
    return {
        "transition": "48 kHz host x2 (96 kHz internal) to 48 kHz host x4 (192 kHz internal)",
        "mechanical_dofs": n,
        "old_rate_coupling_recomputed": True,
        "new_rate_coupling_recomputed": True,
        "energy_old": energy_old,
        "energy_new_if_state_is_retained": energy_retained,
        "coefficient_transition_energy_jump": energy_retained - energy_old,
        "matrix_delta_formula_prediction": matrix_delta,
        "matrix_delta_formula_abs_error": abs((energy_retained - energy_old) - matrix_delta),
        "discarded_energy_on_full_engine9_clear": discarded_energy,
        "post_clear_state_energy": post_clear_energy,
        "clear_energy_ledger_abs_residual": abs(ledger_residual),
        "scope": "synthetic assembled 24-board-mode rate-change witness; it validates the candidate clear-and-ledger algebra, not host callbacks or plugin lifecycle",
    }


def loss_exp_approx(x: float) -> float:
    x2 = x * x
    return 1.0 + x + x2 * (0.5 + x * (0.16666666666666667 + x * (0.041666666666666664 + x * (0.008333333333333333 + x * (0.001388888888888889 + x * (0.0001984126984126984 + x * (0.0000248015873015873 + x * (0.0000027557319223985893 + x * 0.0000002755731922398589))))))))


def loss_pow2_approx(x: float) -> float:
    x = min(3.25, max(-4.0, x))
    whole = int(x)
    if whole > x:
        whole -= 1
    fraction = x - whole
    value = loss_exp_approx(fraction * 0.6931471805599453)
    if whole > 0:
        for _ in range(whole):
            value *= 2.0
    else:
        for _ in range(-whole):
            value *= 0.5
    return value


def loss_log_near_unity(value: float) -> float:
    u = (value - 1.0) / (value + 1.0)
    u2 = u * u
    return 2.0 * u * (1.0 + u2 * (1.0 / 3.0 + u2 * (0.2 + u2 * (1.0 / 7.0 + u2 * 0.1111111111111111))))


def loss_time_normalize(gain: float, pitch: float, reference_midi: float) -> float:
    gain = min(1.0, max(0.0, gain))
    if gain <= 0.0 or gain >= 1.0:
        return gain
    exponent = loss_pow2_approx((reference_midi - pitch) / 12.0)
    return min(1.0, max(0.0, loss_exp_approx(loss_log_near_unity(gain) * exponent)))


def build_loss_mapping_fixture(profile: dict) -> dict:
    string = profile["string"]
    ag = string["agraffe"]
    refs = [float(x) for x in string["reference_pitches"]]
    b_values = [float(x) for x in string["inharmonicity_b"]]
    rows = []
    max_pole_identity_error = 0.0
    for pitch in (21.0, 60.0, 108.0):
        key = min(1.0, max(0.0, (pitch - 21.0) / 87.0))
        b_ref = interp(refs, b_values, pitch)
        wound = min(1.0, max(0.0, (float(string["wound_reference_midi"]) - pitch) / float(string["wound_transition_width_midi"])))
        register_gate = min(1.0, max(0.0, (float(string["reference_loss_register_start"]) - key) / float(string["reference_loss_register_width"])))
        reference_loss = float(string["reference_loss_base"]) * register_gate
        for snapshot in (0.0, 0.35, 1.0):
            b = b_ref * snapshot / INHARMONICITY_REFERENCE
            f1 = 440.0 * 2.0 ** ((pitch - 69.0) / 12.0)
            f0 = f1 / math.sqrt(1.0 + b)
            for damping_value in (0.0, 0.28, 1.0):
                reflection = float(ag["reflection_loss_base"]) - (
                    float(ag["key_loss_base"]) + float(ag["key_loss_coefficient"]) * key
                ) * (float(ag["damping_base"]) + float(ag["damping_coefficient"]) * damping_value)
                reflection -= reference_loss * float(ag["reference_loss_multiplier"])
                reflection = min(float(ag["passive_max"]), max(float(ag["passive_min"]), reflection))
                gain = loss_time_normalize(reflection, pitch, float(string["decay_reference_midi"]))
                a_ag = min(float(ag["passive_max"]), max(float(ag["passive_min"]),
                           float(ag["lowpass_base"]) - float(ag["lowpass_damping_coefficient"]) * damping_value
                           - float(ag["lowpass_key_coefficient"]) * key))
                h_ag = (float(ag["high_frequency_loss_base"])
                        + float(ag["high_frequency_loss_damping_coefficient"]) * damping_value
                        + float(ag["high_frequency_loss_key_coefficient"]) * key
                        + float(ag["high_frequency_loss_wound_coefficient"]) * wound)
                disp = float(string["dispersion_base"]) + snapshot * (
                    float(string["dispersion_inharmonicity_base"])
                    + float(string["dispersion_inharmonicity_key_scale"]) * key
                )
                a_disp = min(0.72, max(-0.72, disp * float(ag["dispersion_multiplier"])))
                release_loss = (float(string["release_loss_base"])
                                + float(string["release_loss_damping_scale"]) * damping_value
                                + float(string["release_loss_key_scale"]) * key)
                release_factor = 1.0 - release_loss
                retained = mode_count(f1, b, 0.43 * 96000.0)
                selected_modes = sorted(set((min(1, retained), min(2, retained), min(8, retained))))
                for n in selected_modes:
                    fn = mode_frequency(f1, b, n)
                    omega = 2.0 * math.pi * fn
                    omega_sample = 2.0 * math.pi * fn / 96000.0
                    z_inv = complex(math.cos(omega_sample), -math.sin(omega_sample))
                    lp = a_ag / (1.0 - (1.0 - a_ag) * z_inv)
                    allpass = (z_inv - a_disp) / (1.0 - a_disp * z_inv)
                    rho = gain * abs(((1.0 - h_ag) + h_ag * lp) * allpass)
                    rho_release = rho * release_factor
                    if not (0.0 < rho <= 1.0 and 0.0 < rho_release <= rho):
                        raise ArithmeticError("rev5 agraffe/release attenuation is outside its passive range")
                    q_held = -math.pi * fn / (f0 * math.log(rho))
                    q_released = -math.pi * fn / (f0 * math.log(rho_release))
                    if not (math.isfinite(q_held) and math.isfinite(q_released) and q_held > 0.5 and q_released <= q_held):
                        raise ArithmeticError("per-circulation Q mapping is nonfinite or nonpassive")
                    rho_reconstructed = math.exp(-math.pi * fn / (q_held * f0))
                    max_pole_identity_error = max(max_pole_identity_error, abs(rho_reconstructed - rho))
                    rows.append({"midi": int(pitch), "inharmonicity_snapshot": snapshot,
                                 "B": b, "damping": damping_value, "mode": n,
                                 "rho_held": rho, "rho_release_factor": release_factor,
                                 "q_held": q_held, "q_released": q_released,
                                 "d_held_per_mass": 2.0 * omega / q_held,
                                 "d_released_per_mass": 2.0 * omega / q_released})
    return {
        "sample_rate_for_frequency_response_hz": 96000,
        "source_profile_sha256": EXPECTED_PRESETS_SHA256,
        "row_count": len(rows),
        "max_q_to_circulation_pole_abs_error": max_pole_identity_error,
        "release_never_reduces_damping": all(row["d_released_per_mass"] >= row["d_held_per_mass"] for row in rows),
        "rows": rows,
        "scope": "double-precision translation of pinned rev5 agraffe coefficients and loss-time-normalize formula; no runtime or audio execution",
    }


def build_coefficient_transition_fixture() -> dict:
    mass_old = [[2.0, 0.2], [0.2, 1.5]]
    mass_new = [[2.1, 0.17], [0.17, 1.55]]
    stiff_old = [[40.0, -3.0], [-3.0, 60.0]]
    stiff_new = [[45.0, -2.8], [-2.8, 65.0]]
    q = [0.03, -0.01]
    v = [0.4, 0.15]
    old_energy = 0.5 * (sum(x * y for x, y in zip(v, matvec(mass_old, v)))
                        + sum(x * y for x, y in zip(q, matvec(stiff_old, q))))
    new_energy = 0.5 * (sum(x * y for x, y in zip(v, matvec(mass_new, v)))
                        + sum(x * y for x, y in zip(q, matvec(stiff_new, q))))
    predicted_jump = 0.5 * (sum(v[i] * sum((mass_new[i][j] - mass_old[i][j]) * v[j] for j in range(2)) for i in range(2))
                            + sum(q[i] * sum((stiff_new[i][j] - stiff_old[i][j]) * q[j] for j in range(2)) for i in range(2)))
    discarded = old_energy
    post_clear_energy = 0.0
    clear_ledger_residual = post_clear_energy + discarded - old_energy

    dt = 1.0 / 96000.0
    damp_old = [[0.2, 0.0], [0.0, 0.3]]
    b = [1.0, -0.3]
    damp_new = [[damp_old[i][j] + 0.4 * b[i] * b[j] for j in range(2)] for i in range(2)]
    if not (cholesky_ok(damp_old) and cholesky_ok(damp_new)):
        raise ArithmeticError("damping-only release/pedal matrices are not positive definite")
    a = [[2.0 * mass_old[i][j] / dt + damp_new[i][j] + 0.5 * dt * stiff_old[i][j] for j in range(2)] for i in range(2)]
    v0 = [0.2, -0.1]
    q0 = [0.01, -0.015]
    vmid = solve(a, [2.0 * x / dt - y for x, y in zip(matvec(mass_old, v0), matvec(stiff_old, q0))])
    v1 = [2.0 * vmid[i] - v0[i] for i in range(2)]
    q1 = [q0[i] + dt * vmid[i] for i in range(2)]
    e0 = 0.5 * (sum(x * y for x, y in zip(v0, matvec(mass_old, v0))) + sum(x * y for x, y in zip(q0, matvec(stiff_old, q0))))
    e1 = 0.5 * (sum(x * y for x, y in zip(v1, matvec(mass_old, v1))) + sum(x * y for x, y in zip(q1, matvec(stiff_old, q1))))
    dissipation = dt * sum(x * y for x, y in zip(vmid, matvec(damp_new, vmid)))
    damping_residual = (e1 - e0) + dissipation
    return {
        "energy_old": old_energy,
        "energy_new_if_state_is_retained": new_energy,
        "coefficient_transition_energy_jump": new_energy - old_energy,
        "matrix_delta_formula_prediction": predicted_jump,
        "matrix_delta_formula_abs_error": abs((new_energy - old_energy) - predicted_jump),
        "discarded_energy_on_full_engine9_clear": discarded,
        "post_clear_state_energy": post_clear_energy,
        "clear_energy_ledger_abs_residual": abs(clear_ledger_residual),
        "d_only_update_energy_delta": e1 - e0,
        "d_only_update_dissipation": dissipation,
        "d_only_energy_identity_abs_residual": abs(damping_residual),
        "d_only_matrices_are_positive_definite": True,
        "scope": "algebraic transition witness including matrix cross terms; it does not execute host rate changes or plugin lifecycle",
    }


def build_32_contact_fixture(profile: dict) -> dict:
    """Exercise 32 simultaneous max-hardness/max-velocity contacts on 24 board modes."""
    voices = 32
    internal = 96000.0
    dt = 1.0 / internal
    size_amount = 1.0
    sb = profile["soundboard"]
    size_scale = float(sb["size_scale_min"]) + size_amount * (float(sb["size_scale_max"]) - float(sb["size_scale_min"]))
    feedback_scale = [float(x) for x in sb["feedback_scale"]]
    modes = sb["modes"]
    board_n = len(modes)
    c_sb = zeros(3, board_n)
    board_rows = []
    for j, mode in enumerate(modes):
        zone_shape = [float(mode[key]) for key in ("zone_b", "zone_m", "zone_t")]
        returned = [float(mode[key]) * feedback_scale[z] for z, key in enumerate(("feedback_b", "feedback_m", "feedback_t"))]
        shape_norm = sum(x * x for x in zone_shape)
        alpha = max(0.0, sum(x * y for x, y in zip(zone_shape, returned)) / shape_norm) if shape_norm > 0.0 else 0.0
        f = float(mode["frequency_hz"]) * size_scale
        omega_c = 2.0 * internal * math.tan(math.pi * f / internal)
        for z in range(3):
            c_sb[z][j] = math.sqrt(alpha * omega_c) * zone_shape[z]
        board_rows.append((omega_c, float(mode["q"])))

    size = voices * 2 + board_n  # One hammer and one string mode per voice, plus all board modes.
    board_start = voices * 2
    mass, stiff, damp = zeros(size), zeros(size), zeros(size)
    for j, (omega_c, q_mode) in enumerate(board_rows):
        idx = board_start + j
        mass[idx][idx] = 1.0
        stiff[idx][idx] = omega_c * omega_c
        damp[idx][idx] = 2.0 * omega_c / q_mode

    midi = 21.0
    f1 = 440.0 * 2.0 ** ((midi - 69.0) / 12.0)
    string = profile["string"]
    b_ref = interp([float(x) for x in string["reference_pitches"]],
                   [float(x) for x in string["inharmonicity_b"]], midi)
    b_value = b_ref / INHARMONICITY_REFERENCE  # Maximum public parameter-73 snapshot is 1.
    f0 = f1 / math.sqrt(1.0 + b_value)
    length, z_i = 1.0, 1.0
    wave_speed = 2.0 * length * f0
    mu = z_i / wave_speed
    tension = mu * wave_speed * wave_speed
    ei = b_value * tension * length * length / (math.pi * math.pi)
    omega = 2.0 * math.pi * f1
    omega_c = 2.0 * internal * math.tan(math.pi * f1 / internal)
    string_mass = mu * length / 2.0
    cross = mu * length / math.pi
    strike = float(string["strike_position_bass"])
    # The pinned zone function gives the low-bass gate endpoint (1, 0, 0) at MIDI 21.
    zone = (1.0, 0.0, 0.0)
    p = [sum(c_sb[z][j] * zone[z] for z in range(3)) for j in range(board_n)]
    hammer_mass = float(profile["hammer"]["mass_hard"])
    string_damping = 2.0 * string_mass * omega / 18.0
    for voice in range(voices):
        hammer_idx = 2 * voice
        string_idx = hammer_idx + 1
        mass[hammer_idx][hammer_idx] = hammer_mass
        mass[string_idx][string_idx] = string_mass
        stiff[string_idx][string_idx] = string_mass * omega_c * omega_c
        damp[string_idx][string_idx] = string_damping
        for j in range(board_n):
            board_idx = board_start + j
            mass[string_idx][board_idx] += cross * p[j]
            mass[board_idx][string_idx] += cross * p[j]
            for k in range(board_n):
                mass[board_start + j][board_start + k] += mu * length / 3.0 * p[j] * p[k]
                stiff[board_start + j][board_start + k] += tension / length * p[j] * p[k]

    contacts = zeros(size, voices)
    string_contact = -math.sin(math.pi * strike)
    for voice in range(voices):
        hammer_idx = 2 * voice
        string_idx = hammer_idx + 1
        contacts[hammer_idx][voice] = 1.0
        contacts[string_idx][voice] = string_contact
        for j in range(board_n):
            contacts[board_start + j][voice] = -strike * p[j]

    a = zeros(size)
    for i in range(size):
        for j in range(size):
            a[i][j] = 2.0 * mass[i][j] / dt + damp[i][j] + 0.5 * dt * stiff[i][j]
    if not (cholesky_ok(mass) and positive_semidefinite_ok(stiff) and positive_semidefinite_ok(damp) and cholesky_ok(a)):
        raise ArithmeticError("32-contact fixture must have SPD M/A and PSD K/D")

    hammer = profile["hammer"]
    hardness_velocity = (float(hammer["initial_velocity_base"]) + float(hammer["initial_velocity_velocity_scale"])) * (
        float(hammer["initial_velocity_hardness_base"]) + float(hammer["initial_velocity_hardness_scale"])
    )
    q0, v0 = [0.0] * size, [0.0] * size
    for voice in range(voices):
        v0[2 * voice] = hardness_velocity
    rhs = [2.0 * value / dt for value in matvec(mass, v0)]
    hard_stiffness = float(hammer["force_scale"]) * float(hammer["stiffness_hard"])
    contact = run_contact_fixture(
        "32_simultaneous_max_hardness_and_velocity",
        4.0,
        hard_stiffness,
        float(hammer["compression_max_normalized"]),
        float(hammer["compression_scale"]),
        float(hammer["contact_loss_hard"]),
        (0.0,) * voices,
        dt,
        a,
        mass,
        stiff,
        damp,
        contacts,
        rhs,
        v0,
        q0,
    )
    contact["simultaneous_contacts"] = voices
    contact["board_modal_coordinates"] = board_n
    contact["internal_hz"] = int(internal)
    contact["hardness_velocity_snapshot"] = hardness_velocity
    contact["midi"] = 21
    contact["strike_position_fraction"] = strike
    contact["zone_weights"] = list(zone)
    contact["mass_spd"] = True
    contact["stiffness_psd"] = True
    contact["damping_psd"] = True
    contact["midpoint_matrix_spd"] = True
    contact["fixture_scope"] = "synthetic 32-contact dense full-system and 32x32 contact Schur solve on one shared 24-mode board; no native production execution"
    return contact


def main() -> None:
    raw = PRESETS.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    if sha != EXPECTED_PRESETS_SHA256:
        fail(f"rev5 source hash changed: expected {EXPECTED_PRESETS_SHA256}, got {sha}")
    data = json.loads(raw)
    profile = data["concert_grand"]["engine_config"]
    if profile.get("revision") != 5:
        fail(f"expected immutable rev5 profile, got revision={profile.get('revision')}")
    inventory, mode_summary = mode_inventory(profile)
    projection = board_projection(profile)
    fixture = build_fixture(profile)
    modal_fixture = build_modal_board_fixture(profile, include_matrices=True)
    rate_transition = build_rate_transition_fixture(profile, modal_fixture)
    coefficient_transition = build_coefficient_transition_fixture()
    loss_mapping = build_loss_mapping_fixture(profile)
    contact_32 = build_32_contact_fixture(profile)
    report = {
        "title": "Issue #7 physical-model v3 zero-audio mathematical design fixture",
        "source_sha256": sha,
        "source_revision": profile["revision"],
        "mode_inventory_summary": mode_summary,
        "board_prewarp_projection": projection,
        "independent_linear_fixture": fixture,
        "24_mode_three_port_fixture": modal_fixture,
        "rate_change_energy_fixture": rate_transition,
        "d_only_release_pedal_fixture": coefficient_transition,
        "per_mode_loss_mapping_fixture": loss_mapping,
        "32_contact_fixture": contact_32,
        "assertions": {
            "revision5_source_unchanged": True,
            "mode_cap_is_data_derived_not_fixed": mode_summary["maximum_mode_count_per_lane"] == 12008,
            "accounting_endpoint_high_key_cutoff_limitation_is_reported": mode_summary["minimum_rate_endpoint_example"]["mode_count"] == 0 and mode_summary["minimum_rate_endpoint_example"]["fundamental_exceeds_cutoff"],
            "packed_modal_pool_under_32MiB": mode_summary["32_voice_static_float_capacity"]["total_bytes"] < 32 * 1024 * 1024,
            "full_and_schur_recurrence_agree": fixture["max_abs_full_vs_board_schur_scaled"] < 1.0e-10,
            "energy_identity_closes": fixture["energy_balance_residual_abs"] / fixture["energy_balance_residual_scale"] < 1.0e-10,
            "contact_port_is_reciprocal": fixture["contact_port_reciprocity_residual_abs"] < 1.0e-10,
            "contact_port_is_passive": min(fixture["contact_port_mobility_quadratic_forms"]) >= -1.0e-12,
            "all_joint_contact_fixtures_converge_within_8_iterations": all(x["dense_newton_iterations"] <= 8 and x["schur_newton_iterations"] <= 8 for x in fixture["joint_contact_fixtures"]),
            "all_joint_contact_residuals_meet_1e-10": all(max(x["scaled_force_residual"], x["schur_scaled_force_residual"]) <= 1.0e-10 for x in fixture["joint_contact_fixtures"]),
            "joint_contact_energy_identity_closes": max(x["energy_balance_residual_abs"] for x in fixture["joint_contact_fixtures"]) < 1.0e-9,
            "joint_contact_loss_is_nonnegative": all(x["contact_dissipation_nonnegative"] for x in fixture["joint_contact_fixtures"]),
            "24_mode_dense_and_woodbury_solve_agree": modal_fixture["max_abs_dense_vs_woodbury_velocity_scaled"] < 1.0e-10,
            "24_mode_port_structure_reconstructs": max(modal_fixture["max_abs_local_to_board_rank3_reconstruction"], modal_fixture["max_abs_board_block_rank3_reconstruction"]) < 1.0e-8,
            "24_mode_port_transfer_is_reciprocal_psd": modal_fixture["max_abs_prewarped_port_transfer_symmetry"] < 1.0e-10 and min(modal_fixture["prewarped_port_transfer_quadratic_forms"]) >= -1.0e-12,
            "24_mode_energy_identity_closes": modal_fixture["energy_identity_residual_abs"] < 1.0e-9,
            "rate_change_matrix_delta_is_exact": rate_transition["matrix_delta_formula_abs_error"] < 1.0e-10,
            "rate_change_full_clear_ledger_closes": rate_transition["clear_energy_ledger_abs_residual"] < 1.0e-12 and rate_transition["post_clear_state_energy"] == 0.0,
            "live_release_pedal_changes_d_only": coefficient_transition["d_only_matrices_are_positive_definite"] and coefficient_transition["d_only_energy_identity_abs_residual"] < 1.0e-9,
            "per_mode_loss_mapping_is_passive": loss_mapping["release_never_reduces_damping"] and loss_mapping["max_q_to_circulation_pole_abs_error"] < 1.0e-12,
            "32_contact_dense_and_schur_converge_within_8": contact_32["dense_newton_iterations"] <= 8 and contact_32["schur_newton_iterations"] <= 8,
            "32_contact_residual_meets_1e-10": max(contact_32["scaled_force_residual"], contact_32["schur_scaled_force_residual"]) <= 1.0e-10,
            "32_contact_dense_and_schur_forces_agree": contact_32["max_abs_dense_vs_schur_force"] < 1.0e-7,
            "32_contact_energy_identity_closes": contact_32["energy_balance_residual_scaled"] < 1.0e-9,
            "32_contact_loss_is_nonnegative": contact_32["contact_dissipation_nonnegative"],
        },
        "limitations": [
            "The contact and coefficient fixtures are synthetic Python double-precision witnesses, not native production or plugin-lifecycle execution.",
            "The per-mode loss fixture translates rev5 agraffe coefficient/time-normalization formulas at selected core rates and key/control points; it is not a runtime or decay-listening qualification.",
            "The bounded 8,001..192,000 Hz host accounting envelope includes x1/x2/x4 through 768 kHz internal; source-accepted rates above that envelope have no static-capacity bound here and require an owner compatibility decision before runtime work.",
            "The 32-contact case uses one low-register string mode per voice and all 24 board modes; it does not prove worst-case multi-lane/all-mode CPU or all nonlinear line-search states.",
            "CPU timing, whole-instance ABI memory, and the numerical port-tail/reduction error were not measured; no reduction order or transfer-error tolerance is claimed.",
            "The prior output-decimator transient alias error remains unmeasured.",
            "No plugin runtime, WASM, native production build, or audio render is executed.",
        ],
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    if not all(report["assertions"].values()):
        fail("one or more mathematical fixture assertions failed")


if __name__ == "__main__":
    main()
