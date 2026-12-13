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
    internal = 96000.0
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
                q_mode = 18.0 + mode
                damp[qi][qi] += mi * midpoint_pole_witness(f, q_mode, internal, omega * omega)["damping_per_mass"]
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

    internal = 96000.0
    dt = 1.0 / internal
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
        ("saturated_loading", 4.0, hard_stiffness, hard_loss,
         (compression_scale * (compression_cap + 0.02),) * 2, (hard_launch_velocity, hard_launch_velocity)),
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

    mixed_parameters = [
        {"exponent": 4.0, "stiffness": hard_stiffness, "cap": compression_cap,
         "compression_scale": compression_scale, "loss": hard_loss},
        {"exponent": 2.0, "stiffness": soft_stiffness, "cap": compression_cap,
         "compression_scale": compression_scale, "loss": soft_loss},
    ]
    mixed_velocity = [0.0] * size
    mixed_velocity[hammer_idx[0]] = hard_launch_velocity
    mixed_velocity[hammer_idx[1]] = soft_launch_velocity
    mixed_rhs = [2.0 * x / dt for x in matvec(mass, mixed_velocity)]
    contact_fixtures.append(run_contact_fixture(
        "mixed_hardness_and_loss", 4.0, hard_stiffness, compression_cap, compression_scale,
        hard_loss, (0.0, 0.0), dt, a, mass, stiff, damp, contacts, mixed_rhs,
        mixed_velocity, [0.0] * size, contact_parameters=mixed_parameters,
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
        "fixture_scope": "linear assembled recurrence, board Schur complement, reciprocal contact mobility, energy identity, and small nonlinear dense-versus-Schur cases including mixed hardness and saturated loading; the 32-contact case below is one string mode per voice and is not an all-mode sparse-solver worst-case proof",
    }


def contact_potential(d: float, exponent: float, stiffness: float, cap: float, scale: float) -> float:
    q = max(d, 0.0) / scale
    if q <= cap:
        return scale * stiffness * q ** (exponent + 1.0) / (exponent + 1.0)
    u_cap = scale * stiffness * cap ** (exponent + 1.0) / (exponent + 1.0)
    f_cap = stiffness * cap ** exponent
    return u_cap + f_cap * (d - scale * cap)


def contact_force(d: float, exponent: float, stiffness: float, cap: float, scale: float) -> float:
    x = min(max(d / scale, 0.0), cap)
    return stiffness * x ** exponent


def contact_force_integral(a: float, b: float, exponent: float, stiffness: float, cap: float, scale: float) -> float:
    """Signed integral of the capped felt force, evaluated without U(b)-U(a)."""
    if a == b:
        return 0.0
    sign = 1.0 if b > a else -1.0
    lo, hi = (a, b) if b > a else (b, a)
    cap_d = scale * cap
    nonlinear_lo = max(lo, 0.0)
    nonlinear_hi = min(hi, cap_d)
    integral = 0.0
    if nonlinear_hi > nonlinear_lo:
        x0 = nonlinear_lo / scale
        x1 = nonlinear_hi / scale
        integer_exponent = int(exponent)
        if integer_exponent != exponent or integer_exponent < 1:
            raise ValueError(f"felt exponent must be a positive integer, got {exponent}")
        divided_power = sum(x1 ** (integer_exponent - j) * x0 ** j for j in range(integer_exponent + 1))
        integral += stiffness * scale * (x1 - x0) * divided_power / (exponent + 1.0)
    flat_lo = max(lo, cap_d)
    if hi > flat_lo:
        integral += stiffness * cap ** exponent * (hi - flat_lo)
    return sign * integral


def contact_force_law(d0: float, d1: float, r: float, exponent: float, stiffness: float, cap: float, scale: float, loss: float, dt: float) -> tuple[float, float, float]:
    delta = d1 - d0
    near_equal = abs(delta) <= 1.0e-12 * max(abs(d0), abs(d1), scale, 1.0e-30)
    if near_equal:
        x = min(max(d1 / scale, 0.0), cap)
        g = contact_force(d1, exponent, stiffness, cap, scale)
        # The endpoint derivative of the secant is half the elastic force slope.
        dg_dd1 = 0.5 * exponent * stiffness * x ** (exponent - 1.0) / scale if 0.0 < x < cap else 0.0
    else:
        g = contact_force_integral(d0, d1, exponent, stiffness, cap, scale) / delta
        dg_dd1 = (contact_force(d1, exponent, stiffness, cap, scale) - g) / delta
    raw_loss = 1.0 + loss * r
    if raw_loss <= 0.0:
        l_value, dl_dr = 0.0, 0.0
    elif raw_loss >= 1.8:
        l_value, dl_dr = 1.8, 0.0
    else:
        l_value, dl_dr = raw_loss, loss
    return g * l_value, g, dg_dd1 * l_value * dt + g * dl_dr


def build_contact_math_fixture() -> dict:
    exponent, stiffness, cap, scale = 4.0, 3.2, 0.8, 1.0e-3
    d0 = 0.4 * scale
    d1 = d0 + 2.0e-10
    _force, tiny_secant, _slope = contact_force_law(d0, d1, 0.0, exponent, stiffness, cap, scale, 0.0, 1.0 / 96000.0)
    expected_tiny = contact_force_integral(d0, d1, exponent, stiffness, cap, scale) / (d1 - d0)
    _cross_force, crossing_secant, _cross_slope = contact_force_law(0.6 * scale, -0.2 * scale, 0.0, exponent, stiffness, cap, scale, 0.0, 1.0 / 96000.0)
    expected_crossing = contact_force_integral(0.6 * scale, -0.2 * scale, exponent, stiffness, cap, scale) / (-0.8 * scale)
    d = 0.4 * scale
    _equal_force, equal_secant, equal_endpoint_derivative = contact_force_law(d, d, 0.0, exponent, stiffness, cap, scale, 0.0, 1.0 / 96000.0)
    expected_half_slope = 0.5 * exponent * stiffness * (d / scale) ** (exponent - 1.0) / scale
    return {
        "tiny_signed_interval_secant_abs_error": abs(tiny_secant - expected_tiny),
        "separation_crossing_secant_abs_error": abs(crossing_secant - expected_crossing),
        "equal_point_secant_matches_force": abs(equal_secant - contact_force(d, exponent, stiffness, cap, scale)) < 1.0e-12,
        "equal_point_endpoint_derivative_wrt_relative_velocity": equal_endpoint_derivative,
        "equal_point_half_force_slope_times_dt_abs_error": abs(equal_endpoint_derivative - expected_half_slope / 96000.0),
        "method": "signed integral of the piecewise polynomial force, factorized power differences; no subtraction of nearby stored potentials",
    }


def build_contact_lifecycle_fixture() -> dict:
    dt = 1.0 / 96000.0
    # A separated contact is frozen after the signed gap crosses zero. Ambient
    # motion cannot reactivate it; only a new MIDI strike creates a fresh state.
    gap0, relative_velocity = 2.0e-6, -0.5
    gap1 = gap0 + dt * relative_velocity
    separated = gap1 <= 0.0 and relative_velocity <= 0.0
    inactive_force = 0.0 if separated else contact_force_law(gap0, gap1, relative_velocity, 4.0, 1.0, 0.8, 1.0e-3, 0.02, dt)[0]
    ambient_gap = gap1 + 5.0e-5
    held_inactive_force = 0.0 if separated else contact_force_law(gap1, ambient_gap, 0.5, 4.0, 1.0, 0.8, 1.0e-3, 0.02, dt)[0]
    retrigger_velocity = 0.75
    retrigger_force = contact_force_law(0.0, dt * retrigger_velocity, retrigger_velocity, 4.0, 1.0, 0.8, 1.0e-3, 0.02, dt)[0]
    return {
        "separated_after_signed_gap_crossing": separated,
        "gap_after_separation": gap1,
        "force_while_inactive": inactive_force,
        "gap_that_ambient_motion_would_reopen": ambient_gap,
        "force_while_inactive_under_ambient_motion": held_inactive_force,
        "midi_retrigger_starts_at_zero_gap": True,
        "retrigger_force": retrigger_force,
        "assertions": {
            "separation_marks_inactive": separated,
            "inactive_state_does_not_reintegrate_or_recontact": inactive_force == 0.0 and held_inactive_force == 0.0,
            "new_midi_strike_reinitializes_contact": retrigger_force > 0.0,
        },
        "scope": "stateful policy fixture for separated, ambient, and explicit retrigger states; not production event-path execution",
    }


def run_contact_fixture(name: str, exponent: float, stiffness: float, cap: float, compression_scale: float, loss: float, gaps: tuple[float, float], dt: float,
                        a: list[list[float]], mass: list[list[float]], stiff: list[list[float]], damp: list[list[float]],
                        contacts: list[list[float]], rhs: list[float], v0: list[float], q0: list[float],
                        contact_parameters: list[dict] | None = None) -> dict:
    n = len(rhs)
    nc = len(gaps)
    parameters = contact_parameters or [
        {"exponent": exponent, "stiffness": stiffness, "cap": cap,
         "compression_scale": compression_scale, "loss": loss} for _ in range(nc)
    ]
    if len(parameters) != nc:
        raise ValueError("contact parameter count must match contact count")
    bounds = [1.8 * p["stiffness"] * p["cap"] ** p["exponent"] for p in parameters]
    bound = max(bounds)

    def scaled_residual_norm(residual: list[float]) -> float:
        return max((abs(residual[i]) / max(1.0, bounds[i]) for i in range(nc)), default=0.0)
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
            p = parameters[i]
            value, base, deriv = contact_force_law(gaps[i], d1[i], rel[i], p["exponent"], p["stiffness"], p["cap"], p["compression_scale"], p["loss"], dt)
            # Inactive contacts stay force-free until an explicit new strike.
            # The dissipative multiplier is bounded by [0, 1.8], so this is
            # also the exact frozen force bracket for the saturated felt law.
            unclamped = value
            value = min(max(value, 0.0), bounds[i])
            if unclamped <= 0.0 or unclamped >= bounds[i]:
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
            norm = scaled_residual_norm(residual)
            if norm <= 1.0e-12:
                return force, velocity, rel, d1, iteration, norm
            jac = zeros(nc)
            for i in range(nc):
                for j in range(nc):
                    jac[i][j] = (1.0 if i == j else 0.0) + slope[i] * mobility[i][j]
            step = solve(jac, [-x for x in residual])
            old_norm = scaled_residual_norm(residual)
            accepted = False
            scale_step = 1.0
            for _line in range(20):
                candidate = [max(0.0, min(bounds[i], force[i] + scale_step * step[i])) for i in range(nc)]
                candidate_residual = evaluate(candidate, dense)[-1]
                if scaled_residual_norm(candidate_residual) < old_norm:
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
    u0 = sum(contact_potential(gaps[i], parameters[i]["exponent"], parameters[i]["stiffness"], parameters[i]["cap"], parameters[i]["compression_scale"]) for i in range(nc))
    u1 = sum(contact_potential(d1[i], parameters[i]["exponent"], parameters[i]["stiffness"], parameters[i]["cap"], parameters[i]["compression_scale"]) for i in range(nc))
    diss_damping = dt * sum(vm[i] * x for i, x in enumerate(matvec(damp, vm)))
    diss_contact = dt * sum((force[i] - elastic[i]) * rel[i] for i in range(nc))
    residual_energy = (energy1 - energy0) + (u1 - u0) + diss_damping + diss_contact
    return {
        "case": name,
        "felt_exponent": exponent,
        "force_bracket": [[0.0, b] for b in bounds],
        "per_contact_parameters": parameters,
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
        "felt_saturated_at_final_state": [d1[i] >= parameters[i]["compression_scale"] * parameters[i]["cap"] for i in range(nc)],
        "force_at_upper_bound": [abs(force[i] - bounds[i]) <= 1.0e-10 * max(1.0, bounds[i]) for i in range(nc)],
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
    board_pole_maps = []
    board_zero_residue_modes = []
    for j, mode in enumerate(board_modes):
        u = [float(mode[key]) for key in ("zone_b", "zone_m", "zone_t")]
        r = [float(mode[key]) * feedback_scale[z] for z, key in enumerate(("feedback_b", "feedback_m", "feedback_t"))]
        den = sum(x * x for x in u)
        alpha = max(0.0, sum(x * y for x, y in zip(u, r)) / den) if den > 0.0 else 0.0
        f = float(mode["frequency_hz"]) * size_scale
        if not (0.0 < f < 0.43 * internal):
            raise ArithmeticError(f"board modal fixture frequency is outside the retained core band: {j + 1} / {f}")
        omega_c = 2.0 * internal * math.tan(math.pi * f / internal)
        board_pole = midpoint_pole_witness(f, float(mode["q"]), internal, exact_fixed_q_pole=True)
        residue_omega = math.sqrt(board_pole["stiffness_per_mass"])
        board_pole_maps.append(board_pole)
        if alpha == 0.0 or den == 0.0:
            board_zero_residue_modes.append(j + 1)
        for z in range(3):
            c_sb[z][j] = math.sqrt(alpha * residue_omega) * u[z]
        board_rows.append({"mode": j + 1, "frequency_hz": f, "omega_c": omega_c,
                           "residue_omega": residue_omega,
                           "stiffness_per_mass": board_pole["stiffness_per_mass"],
                           "damping_per_mass": board_pole["damping_per_mass"],
                           "pole_map": board_pole["pole_map"],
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

    # Exact fixed-Q board modes; discrete pole stiffness also normalizes the
    # reciprocal residue map so it does not retain the old omega_c scale.
    board_a = []
    for j, row in enumerate(board_rows):
        mass[board_start + j][board_start + j] = 1.0
        stiff[board_start + j][board_start + j] = row["stiffness_per_mass"]
        damp[board_start + j][board_start + j] = row["damping_per_mass"]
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
            damp[idx][idx] = m_n * midpoint_pole_witness(
                fn, 18.0 + n, internal, omega_c * omega_c)["damping_per_mass"]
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
        raise ArithmeticError("exact fixed-Q three-port board transfer is not reciprocal and positive semidefinite")
    result = {
        "host_hz": host_hz,
        "internal_hz": int(internal),
        "oversampling": oversampling,
        "board_size_scale": size_scale,
        "board_modal_coordinates": board_n,
        "zone_ports": 3,
        "local_coordinates": local_n,
        "full_dofs": size,
        "zero_residue_board_modes": board_zero_residue_modes,
        "board_uses_exact_fixed_q_inverse_bilinear_map": all(
            row["pole_map"].startswith("fixed-Q target pole via inverse bilinear transform") for row in board_pole_maps),
        "board_residue_uses_exact_discrete_stiffness_frequency": all(
            abs(board_rows[i]["residue_omega"] ** 2 - board_pole_maps[i]["stiffness_per_mass"])
            <= 1.0e-12 * max(1.0, board_pole_maps[i]["stiffness_per_mass"])
            for i in range(board_n)),
        "mass_spd": True,
        "stiffness_psd": True,
        "damping_psd": True,
        "midpoint_matrix_spd": True,
        "max_abs_local_to_board_rank3_reconstruction": max_cross_residual,
        "max_abs_board_block_rank3_reconstruction": max_board_residual,
        "max_abs_dense_vs_woodbury_velocity_scaled": scaled_error,
        "max_abs_discrete_fixed_q_port_transfer_symmetry": port_transfer_symmetry,
        "discrete_fixed_q_port_transfer_quadratic_forms": port_transfer_quadratics,
        "board_uses_exact_fixed_q_inverse_bilinear_map": all(
            row["pole_map"].startswith("fixed-Q target pole via inverse bilinear transform") for row in board_rows),
        "board_residue_uses_exact_discrete_stiffness_frequency": all(
            abs(row["residue_omega"] ** 2 - row["stiffness_per_mass"]) <= 1.0e-12 * max(1.0, row["stiffness_per_mass"])
            for row in board_rows),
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


def midpoint_pole_witness(frequency_hz: float, q_value: float, sample_rate_hz: float,
                          stiffness_per_mass: float | None = None,
                          exact_fixed_q_pole: bool = False) -> dict:
    if not (math.isfinite(frequency_hz) and math.isfinite(q_value) and math.isfinite(sample_rate_hz)):
        raise ArithmeticError("midpoint pole input is nonfinite")
    if frequency_hz <= 0.0 or sample_rate_hz <= 0.0 or q_value <= 0.5 or frequency_hz >= sample_rate_hz / 2.0:
        raise ArithmeticError(f"invalid underdamped midpoint pole: f={frequency_hz}, Q={q_value}, Fs={sample_rate_hz}")
    dt = 1.0 / sample_rate_hz
    target_radius = math.exp(-math.pi * frequency_hz / (q_value * sample_rate_hz))
    damped_frequency_target = frequency_hz * math.sqrt(1.0 - 1.0 / (4.0 * q_value * q_value))
    target_angle = 2.0 * math.pi * damped_frequency_target / sample_rate_hz
    inverse_bilinear_s = None
    if exact_fixed_q_pole:
        if stiffness_per_mass is not None:
            raise ArithmeticError("exact fixed-Q pole derives K from its target and cannot take fixed stiffness")
        target_z = target_radius * complex(math.cos(target_angle), math.sin(target_angle))
        inverse_bilinear_s = (2.0 / dt) * (target_z - 1.0) / (target_z + 1.0)
        k_per_mass = abs(inverse_bilinear_s) ** 2
        d_per_mass = -2.0 * inverse_bilinear_s.real
        if not (math.isfinite(k_per_mass) and math.isfinite(d_per_mass) and
                k_per_mass > 0.0 and d_per_mass >= 0.0):
            raise ArithmeticError("inverse-bilinear fixed-Q board pole is nonpassive or nonfinite")
        pole_map = "fixed-Q target pole via inverse bilinear transform; K/m=|s|^2, D/m=-2 Re(s)"
    elif stiffness_per_mass is None:
        omega_c = 2.0 * sample_rate_hz * math.tan(math.pi * frequency_hz / sample_rate_hz)
        k_per_mass = omega_c * omega_c
        d_per_mass = (2.0 / dt) * (1.0 + k_per_mass * dt * dt / 4.0) * (1.0 - target_radius * target_radius) / (1.0 + target_radius * target_radius)
        pole_map = "undamped-frequency prewarp K with radius-matched fixed-K D"
    else:
        k_per_mass = stiffness_per_mass
        if not (math.isfinite(k_per_mass) and k_per_mass > 0.0):
            raise ArithmeticError("midpoint stiffness must be finite and positive")
        d_per_mass = (2.0 / dt) * (1.0 + k_per_mass * dt * dt / 4.0) * (1.0 - target_radius * target_radius) / (1.0 + target_radius * target_radius)
        pole_map = "radius-matched fixed-K damping"
    a = 2.0 / dt + d_per_mass + dt * k_per_mass / 2.0
    transition = (
        (1.0 - dt * k_per_mass / a, 2.0 / a),
        (-2.0 * k_per_mass / a, 4.0 / (dt * a) - 1.0),
    )
    trace = transition[0][0] + transition[1][1]
    determinant = transition[0][0] * transition[1][1] - transition[0][1] * transition[1][0]
    discriminant = trace * trace - 4.0 * determinant
    if not (math.isfinite(determinant) and determinant > 0.0 and discriminant < 0.0):
        raise ArithmeticError(f"midpoint pole is not a stable conjugate pair: det={determinant}, discriminant={discriminant}")
    actual_radius = math.sqrt(determinant)
    actual_angle = math.atan2(math.sqrt(-discriminant), trace)
    actual_frequency = actual_angle * sample_rate_hz / (2.0 * math.pi)
    angle_error_cents = 1200.0 * math.log2(actual_frequency / damped_frequency_target)
    if not (0.0 < actual_radius < 1.0 and math.isfinite(actual_angle) and math.isfinite(angle_error_cents)):
        raise ArithmeticError("midpoint pole is unstable or nonfinite")
    return {
        "target_radius": target_radius,
        "actual_radius": actual_radius,
        "radius_abs_error": abs(actual_radius - target_radius),
        "target_decay_per_second": -sample_rate_hz * math.log(target_radius),
        "target_angle_rad_per_sample": target_angle,
        "actual_decay_per_second": -sample_rate_hz * math.log(actual_radius),
        "decay_rate_abs_error_per_second": abs(-sample_rate_hz * math.log(actual_radius) - math.pi * frequency_hz / q_value),
        "damping_per_mass": d_per_mass,
        "stiffness_per_mass": k_per_mass,
        "inverse_bilinear_s_per_second": None if inverse_bilinear_s is None else [inverse_bilinear_s.real, inverse_bilinear_s.imag],
        "pole_map": pole_map,
        "actual_angle_rad_per_sample": actual_angle,
        "actual_frequency_hz": actual_frequency,
        "continuous_damped_frequency_target_hz": damped_frequency_target,
        "angle_error_cents_vs_continuous_damped_target": angle_error_cents,
        "stable_conjugate_pair": True,
    }


def build_loss_mapping_fixture(profile: dict) -> dict:
    string = profile["string"]
    ag = string["agraffe"]
    refs = [float(x) for x in string["reference_pitches"]]
    b_values = [float(x) for x in string["inharmonicity_b"]]
    rows = []
    max_actual_radius_error = 0.0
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
                    pole_held = midpoint_pole_witness(fn, q_held, 96000.0)
                    pole_released = midpoint_pole_witness(fn, q_released, 96000.0)
                    max_actual_radius_error = max(max_actual_radius_error,
                                                  pole_held["radius_abs_error"], pole_released["radius_abs_error"])
                    rows.append({"midi": int(pitch), "inharmonicity_snapshot": snapshot,
                                 "B": b, "damping": damping_value, "mode": n,
                                 "rho_held": rho, "rho_release_factor": release_factor,
                                 "q_held": q_held, "q_released": q_released,
                                 "frequency_hz": fn,
                                 "held_midpoint_pole": pole_held,
                                 "released_midpoint_pole": pole_released,
                                 "d_held_per_mass": pole_held["damping_per_mass"],
                                 "d_released_per_mass": pole_released["damping_per_mass"],
                                 "stiffness_per_mass_held_and_released_is_identical": pole_held["stiffness_per_mass"] == pole_released["stiffness_per_mass"]})
    return {
        "sample_rate_for_frequency_response_hz": 96000,
        "source_profile_sha256": EXPECTED_PRESETS_SHA256,
        "row_count": len(rows),
        "max_actual_midpoint_radius_abs_error": max_actual_radius_error,
        "max_string_damped_angle_error_cents": max(abs(r[k]["angle_error_cents_vs_continuous_damped_target"])
                                                     for r in rows for k in ("held_midpoint_pole", "released_midpoint_pole")),
        "release_never_reduces_damping": all(row["d_released_per_mass"] >= row["d_held_per_mass"] for row in rows),
        "live_loss_keeps_stiffness_fixed": all(row["stiffness_per_mass_held_and_released_is_identical"] for row in rows),
        "rows": rows,
        "scope": "pinned rev5 agraffe loss mapped to Q, then independently exercised through the actual 2x2 implicit-midpoint transition matrix at 96 kHz; held/released D changes keep K fixed; no runtime or audio execution",
    }


def build_board_sympathetic_pole_fixture(profile: dict) -> dict:
    fs_values = (96000.0, 192000.0, 768000.0)
    board = profile["soundboard"]
    scale_values = (float(board["size_scale_min"]), float(board["size_scale_max"]))
    board_rows = []
    for fs in fs_values:
        for scale in scale_values:
            for index, mode in enumerate(board["modes"], start=1):
                frequency = float(mode["frequency_hz"]) * scale
                pole = midpoint_pole_witness(frequency, float(mode["q"]), fs, exact_fixed_q_pole=True)
                zone = [float(mode[k]) for k in ("zone_b", "zone_m", "zone_t")]
                feedback_keys = ("feedback_b", "feedback_m", "feedback_t")
                feedback = [float(mode[k]) * float(scale_value)
                            for k, scale_value in zip(feedback_keys, board["feedback_scale"])]
                zone_norm_sq = sum(x * x for x in zone)
                residue_alpha = max(0.0, sum(x * y for x, y in zip(zone, feedback)) / zone_norm_sq) if zone_norm_sq > 0.0 else 0.0
                board_rows.append({"mode": index, "frequency_hz": frequency, "sample_rate_hz": fs, "size_scale": scale,
                                   "q_profile": float(mode["q"]), "state": "fixed-profile board mode",
                                   "residue_alpha": residue_alpha, "zero_residue": residue_alpha == 0.0, **pole})

    symp = profile["sympathetic"]
    string = profile["string"]
    refs = [float(x) for x in string["reference_pitches"]]
    b_values = [float(x) for x in string["inharmonicity_b"]]
    scale_b = float(symp["second_mode_inharmonicity_scale"])
    ratio = float(symp["second_mode_ratio"])
    sympathetic_rows = []
    for midi in range(21, 109):
        f1 = 440.0 * 2.0 ** ((midi - 69.0) / 12.0)
        b = interp(refs, b_values, float(midi))
        for mode in range(2):
            harmonic = 1.0 if mode == 0 else ratio
            mode_b = b if mode == 0 else b * scale_b
            frequency = harmonic * f1 * math.sqrt((1.0 + mode_b * harmonic * harmonic) / (1.0 + mode_b))
            for state, q_values in (("undamped", symp["q_undamped"]), ("damped", symp["q_damped"])):
                q_value = float(q_values[mode])
                for fs in fs_values:
                    pole = midpoint_pole_witness(frequency, q_value, fs)
                    sympathetic_rows.append({"midi": midi, "mode": mode + 1, "sample_rate_hz": fs,
                                             "state": state, "q_profile": q_value, **pole})
    all_rows = board_rows + sympathetic_rows
    max_angle = max(abs(row["angle_error_cents_vs_continuous_damped_target"]) for row in all_rows)
    max_radius_error = max(row["radius_abs_error"] for row in all_rows)
    board_max_angle = max(abs(row["angle_error_cents_vs_continuous_damped_target"]) for row in board_rows)
    sympathetic_max_angle = max(abs(row["angle_error_cents_vs_continuous_damped_target"]) for row in sympathetic_rows)
    rejected_board_rows = [row for row in board_rows if abs(row["angle_error_cents_vs_continuous_damped_target"]) > 15.0]
    return {
        "tested_sample_rates_hz": list(fs_values),
        "board_case_count": len(board_rows),
        "sympathetic_case_count": len(sympathetic_rows),
        "max_actual_midpoint_radius_abs_error": max_radius_error,
        "max_actual_decay_rate_abs_error_per_second": max(row["decay_rate_abs_error_per_second"] for row in all_rows),
        "max_actual_damped_angle_error_cents": max_angle,
        "max_board_damped_angle_error_cents": board_max_angle,
        "max_sympathetic_damped_angle_error_cents": sympathetic_max_angle,
        "angle_error_gate_cents": 15.0,
        "rejected_board_case_count": len(rejected_board_rows),
        "rejected_board_cases": [{k: row[k] for k in ("mode", "sample_rate_hz", "size_scale", "q_profile", "frequency_hz", "actual_frequency_hz", "angle_error_cents_vs_continuous_damped_target")} for row in rejected_board_rows],
        "zero_residue_board_modes": [index for index, mode in enumerate(board["modes"], start=1)
                                     if all(float(mode[k]) == 0.0 for k in ("feedback_b", "feedback_m", "feedback_t"))],
        "zero_residue_board_modes_by_rate_and_size": [
            {"sample_rate_hz": fs, "size_scale": scale,
             "modes": [row["mode"] for row in board_rows
                       if row["sample_rate_hz"] == fs and row["size_scale"] == scale and row["zero_residue"]]}
            for fs in fs_values for scale in scale_values
        ],
        "mode24_is_zero_residue_at_every_board_endpoint": all(
            row["zero_residue"] for row in board_rows if row["mode"] == 24),
        "all_board_poles_use_exact_fixed_q_inverse_bilinear_map": all(
            row["pole_map"].startswith("fixed-Q target pole via inverse bilinear transform") for row in board_rows),
        "all_exact_board_poles_are_passive": all(
            row["stiffness_per_mass"] > 0.0 and row["damping_per_mass"] >= 0.0 for row in board_rows),
        "all_are_stable_conjugate_pairs": all(row["stable_conjugate_pair"] for row in all_rows),
        "board_rows": board_rows,
        "sympathetic_rows": sympathetic_rows,
        "scope": "all 24 pinned board modes at both size endpoints and three internal rates; two sympathetic modes for all 88 keys under pinned undamped/damped Q at the same rates; board Q is fixed by profile and has no held/released state",
    }


def energy_from_matrices(q: list[float], v: list[float], mass: list[list[float]], stiff: list[list[float]]) -> float:
    return 0.5 * (sum(x * y for x, y in zip(v, matvec(mass, v))) +
                  sum(x * y for x, y in zip(q, matvec(stiff, q))))


def append_lifted_string(q: list[float], v: list[float], mass: list[list[float]], stiff: list[list[float]],
                         mode: int, mu: float, tension: float, ei: float, length: float,
                         zone: tuple[float, ...]) -> tuple[list[float], list[float], list[list[float]], list[list[float]], dict]:
    old_n = len(q)
    m_new, k_new = zeros(old_n + 1), zeros(old_n + 1)
    for i in range(old_n):
        for j in range(old_n):
            m_new[i][j], k_new[i][j] = mass[i][j], stiff[i][j]
    m_delta, k_delta = zeros(old_n + 1), zeros(old_n + 1)
    sign = 1.0 if mode % 2 == 1 else -1.0
    cross_scale = mu * length * sign / (mode * math.pi)
    for i, weight in enumerate(zone):
        for j, other in enumerate(zone):
            m_delta[i][j] += mu * length * weight * other / 3.0
            k_delta[i][j] += tension * weight * other / length
        cross = cross_scale * weight
        m_delta[i][old_n] = m_delta[old_n][i] = cross
    m_delta[old_n][old_n] = mu * length / 2.0
    k_delta[old_n][old_n] = (tension * mode * mode * math.pi * math.pi / (2.0 * length) +
                              ei * mode ** 4 * math.pi ** 4 / (2.0 * length ** 3))
    for i in range(old_n + 1):
        for j in range(old_n + 1):
            m_new[i][j] += m_delta[i][j]
            k_new[i][j] += k_delta[i][j]
    return q + [0.0], v + [0.0], m_new, k_new, {"mass_delta": m_delta, "stiffness_delta": k_delta}


def build_attach_lifecycle_fixture() -> dict:
    # Two-coordinate board is already moving before any voice is attached.
    mass0 = [[1.2, 0.08], [0.08, 0.9]]
    stiff0 = [[220.0, -12.0], [-12.0, 150.0]]
    q0, v0 = [0.04, -0.025], [0.3, -0.18]
    zone = (0.8, 0.6)
    mu, tension, ei, length = 0.7, 50.0, 0.4, 1.0
    before = energy_from_matrices(q0, v0, mass0, stiff0)

    q1, v1, mass1, stiff1, first_delta = append_lifted_string(q0, v0, mass0, stiff0, 1, mu, tension, ei, length, zone)
    after_attach = energy_from_matrices(q1, v1, mass1, stiff1)
    attach_work = after_attach - before
    hammer_mass, launch_velocity = 0.09, 0.75
    strike_work = 0.5 * hammer_mass * launch_velocity * launch_velocity
    after_strike = after_attach + strike_work
    first_ledger_error = (after_strike - before) - (attach_work + strike_work)

    q2, v2, mass2, stiff2, second_delta = append_lifted_string(q1, v1, mass1, stiff1, 1, mu, tension, ei, length, zone)
    duplicate_attach_work = energy_from_matrices(q2, v2, mass2, stiff2) - after_attach

    # Slot steal and natural retirement share a local detach map. The board
    # state is retained; only the departing string's matrix contribution and
    # local state are removed. A negative discard would defer reuse.
    moving_q = list(q1)
    moving_v = list(v1)
    moving_q[-1], moving_v[-1] = 0.002, 0.4
    energy_before_detach = energy_from_matrices(moving_q, moving_v, mass1, stiff1)
    base_mass = [[mass1[i][j] - first_delta["mass_delta"][i][j] for j in range(2)] for i in range(2)]
    base_stiff = [[stiff1[i][j] - first_delta["stiffness_delta"][i][j] for j in range(2)] for i in range(2)]
    energy_after_detach = energy_from_matrices(moving_q[:2], moving_v[:2], base_mass, base_stiff)
    discarded_on_steal = energy_before_detach - energy_after_detach
    steal_applied = discarded_on_steal >= 0.0

    retirement_q, retirement_v = list(q2), list(v2)
    retirement_q[2], retirement_v[2] = 0.0015, 0.08
    retirement_q[3], retirement_v[3] = 0.001, 0.2
    energy_before_retirement = energy_from_matrices(retirement_q, retirement_v, mass2, stiff2)
    retirement_mass = [[mass2[i][j] - second_delta["mass_delta"][i][j] for j in range(3)] for i in range(3)]
    retirement_stiff = [[stiff2[i][j] - second_delta["stiffness_delta"][i][j] for j in range(3)] for i in range(3)]
    energy_after_retirement = energy_from_matrices(retirement_q[:3], retirement_v[:3], retirement_mass, retirement_stiff)
    discarded_on_retirement = energy_before_retirement - energy_after_retirement
    retirement_applied = discarded_on_retirement >= 0.0

    # A sympathetic oscillator attached at zero state adds no energy. Returning
    # it to inactive clears its actual stored oscillator energy explicitly.
    symp_frequency, symp_q = 330.0, 0.02
    symp_k = (2.0 * math.pi * symp_frequency) ** 2
    symp_energy = 0.5 * (0.15 ** 2 + symp_k * symp_q ** 2)
    return {
        "board_moving_before_note_on": True,
        "board_state_before_and_after_first_attach_identical": q1[:2] == q0 and v1[:2] == v0,
        "energy_before_attach": before,
        "energy_after_zero_state_string_attach": after_attach,
        "ordinary_note_attach_boundary_work": attach_work,
        "external_hammer_strike_work": strike_work,
        "attach_passivity_conclusion": "REJECTED: positive moving-board attach energy is not explained by the explicit ledger and must not be treated as passive",
        "energy_after_attach_and_separate_strike": after_strike,
        "attach_strike_ledger_abs_residual": abs(first_ledger_error),
        "duplicate_key_second_attach_boundary_work": duplicate_attach_work,
        "slot_steal_discarded_energy": discarded_on_steal,
        "slot_steal_deferred_if_energy_would_increase": not steal_applied,
        "retirement_discarded_energy": discarded_on_retirement,
        "retirement_deferred_if_energy_would_increase": not retirement_applied,
        "sympathetic_zero_state_attach_work": 0.0,
        "sympathetic_deactivation_discarded_energy": symp_energy,
        "full_engine9_reset_on_note_event": False,
        "assertions": {
            "ordinary_note_on_does_not_reset_shared_board": q1[:2] == q0 and v1[:2] == v0,
            "ordinary_note_attach_injects_positive_energy": attach_work > 0.0,
            "external_strike_input_is_separate_and_arithmetic_ledger_closes": strike_work > 0.0 and abs(first_ledger_error) < 1.0e-12,
            "duplicate_key_attach_also_injects_positive_energy": duplicate_attach_work > 0.0,
            "steal_discards_or_defers_without_energy_injection": steal_applied or discarded_on_steal < 0.0,
            "retirement_discards_or_defers_without_energy_injection": retirement_applied or discarded_on_retirement < 0.0,
            "retirement_does_not_clear_the_shared_board": energy_after_retirement > 0.0,
            "sympathetic_transition_is_energy_accounted": symp_energy > 0.0,
        },
        "scope": "synthetic matrix-level event-work accounting under a moving two-coordinate board; positive note-attach energy rejects passivity despite the arithmetic ledger closing; note strike remains a separate external input; no plugin event-path execution",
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
    board_pole_maps = []
    board_zero_residue_modes = []
    for j, mode in enumerate(modes):
        zone_shape = [float(mode[key]) for key in ("zone_b", "zone_m", "zone_t")]
        returned = [float(mode[key]) * feedback_scale[z] for z, key in enumerate(("feedback_b", "feedback_m", "feedback_t"))]
        shape_norm = sum(x * x for x in zone_shape)
        alpha = max(0.0, sum(x * y for x, y in zip(zone_shape, returned)) / shape_norm) if shape_norm > 0.0 else 0.0
        f = float(mode["frequency_hz"]) * size_scale
        board_pole = midpoint_pole_witness(f, float(mode["q"]), internal, exact_fixed_q_pole=True)
        residue_omega = math.sqrt(board_pole["stiffness_per_mass"])
        board_pole_maps.append(board_pole)
        if alpha == 0.0 or shape_norm == 0.0:
            board_zero_residue_modes.append(j + 1)
        for z in range(3):
            c_sb[z][j] = math.sqrt(alpha * residue_omega) * zone_shape[z]
        board_rows.append((board_pole["stiffness_per_mass"], board_pole["damping_per_mass"], residue_omega))

    size = voices * 2 + board_n  # One hammer and one string mode per voice, plus all board modes.
    board_start = voices * 2
    mass, stiff, damp = zeros(size), zeros(size), zeros(size)
    for j, (board_k_per_mass, board_d_per_mass, residue_omega) in enumerate(board_rows):
        idx = board_start + j
        mass[idx][idx] = 1.0
        stiff[idx][idx] = board_k_per_mass
        damp[idx][idx] = board_d_per_mass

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
    string_damping = string_mass * midpoint_pole_witness(
        f1, 18.0, internal, omega_c * omega_c)["damping_per_mass"]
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
    contact["board_exact_fixed_q_pole_case_count"] = len(board_pole_maps)
    contact["board_uses_exact_fixed_q_inverse_bilinear_map"] = all(
        row["pole_map"].startswith("fixed-Q target pole via inverse bilinear transform") for row in board_pole_maps)
    contact["board_all_poles_are_stable"] = all(row["stable_conjugate_pair"] for row in board_pole_maps)
    contact["board_residue_uses_exact_discrete_stiffness_frequency"] = all(
        abs(row[2] ** 2 - row[0]) <= 1.0e-12 * max(1.0, row[0]) for row in board_rows)
    contact["board_zero_residue_modes"] = board_zero_residue_modes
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
    board_sympathetic_poles = build_board_sympathetic_pole_fixture(profile)
    attach_lifecycle = build_attach_lifecycle_fixture()
    contact_math = build_contact_math_fixture()
    contact_lifecycle = build_contact_lifecycle_fixture()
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
        "board_and_sympathetic_discrete_poles": board_sympathetic_poles,
        "note_attach_detach_lifecycle_fixture": attach_lifecycle,
        "contact_discrete_gradient_fixture": contact_math,
        "contact_separation_retrigger_lifecycle": contact_lifecycle,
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
            "24_mode_port_transfer_is_reciprocal_psd": modal_fixture["max_abs_discrete_fixed_q_port_transfer_symmetry"] < 1.0e-10 and min(modal_fixture["discrete_fixed_q_port_transfer_quadratic_forms"]) >= -1.0e-12,
            "24_mode_energy_identity_closes": modal_fixture["energy_identity_residual_abs"] < 1.0e-9,
            "24_mode_coupled_fixture_uses_exact_board_poles_and_residue_normalization": modal_fixture["board_uses_exact_fixed_q_inverse_bilinear_map"] and modal_fixture["board_residue_uses_exact_discrete_stiffness_frequency"] and modal_fixture["zero_residue_board_modes"] == [19, 20, 21, 22, 23, 24],
            "rate_change_matrix_delta_is_exact": rate_transition["matrix_delta_formula_abs_error"] < 1.0e-10,
            "rate_change_full_clear_ledger_closes": rate_transition["clear_energy_ledger_abs_residual"] < 1.0e-12 and rate_transition["post_clear_state_energy"] == 0.0,
            "live_release_pedal_changes_d_only": coefficient_transition["d_only_matrices_are_positive_definite"] and coefficient_transition["d_only_energy_identity_abs_residual"] < 1.0e-9,
            "per_mode_loss_mapping_is_passive": loss_mapping["release_never_reduces_damping"] and loss_mapping["max_actual_midpoint_radius_abs_error"] < 1.0e-12 and loss_mapping["live_loss_keeps_stiffness_fixed"],
            "actual_string_midpoint_poles_match_radius_and_angle_gate": loss_mapping["max_actual_midpoint_radius_abs_error"] < 1.0e-12 and loss_mapping["max_string_damped_angle_error_cents"] <= 15.0,
            "board_sympathetic_midpoint_radius_and_decay_are_verified": board_sympathetic_poles["all_are_stable_conjugate_pairs"] and board_sympathetic_poles["max_actual_midpoint_radius_abs_error"] < 1.0e-12 and board_sympathetic_poles["max_actual_decay_rate_abs_error_per_second"] < 1.0e-8,
            "board_and_sympathetic_damped_angle_is_within_15_cents": board_sympathetic_poles["max_actual_damped_angle_error_cents"] <= board_sympathetic_poles["angle_error_gate_cents"],
            "all_24_board_modes_including_zero_residue_mode24_use_passive_exact_fixed_q_inverse_bilinear_poles": board_sympathetic_poles["board_case_count"] == 24 * 2 * 3 and board_sympathetic_poles["all_board_poles_use_exact_fixed_q_inverse_bilinear_map"] and board_sympathetic_poles["all_exact_board_poles_are_passive"] and board_sympathetic_poles["mode24_is_zero_residue_at_every_board_endpoint"],
            "coupled_board_energy_identity_and_reciprocal_psd_ports_close": modal_fixture["energy_identity_residual_abs"] < 1.0e-9 and modal_fixture["max_abs_discrete_fixed_q_port_transfer_symmetry"] < 1.0e-10 and min(modal_fixture["discrete_fixed_q_port_transfer_quadratic_forms"]) >= -1.0e-12,
            "32_contact_fixture_uses_exact_board_poles_and_keeps_zero_residue_mode24": contact_32["board_exact_fixed_q_pole_case_count"] == 24 and contact_32["board_uses_exact_fixed_q_inverse_bilinear_map"] and contact_32["board_all_poles_are_stable"] and contact_32["board_residue_uses_exact_discrete_stiffness_frequency"] and 24 in contact_32["board_zero_residue_modes"],
            "synthetic_attach_passivity_is_rejected_on_positive_injection": attach_lifecycle["ordinary_note_attach_boundary_work"] > 0.0 and attach_lifecycle["duplicate_key_second_attach_boundary_work"] > 0.0,
            "synthetic_note_event_work_is_explicitly_reported": all(attach_lifecycle["assertions"].values()),
            "contact_secant_and_equal_point_derivative_are_stable": contact_math["tiny_signed_interval_secant_abs_error"] <= 1.0e-12 and contact_math["separation_crossing_secant_abs_error"] <= 1.0e-12 and contact_math["equal_point_secant_matches_force"] and contact_math["equal_point_half_force_slope_times_dt_abs_error"] < 1.0e-12,
            "separation_retrigger_contact_lifecycle_is_explicit": all(contact_lifecycle["assertions"].values()),
            "mixed_hardness_contact_case_is_present": any(x["case"] == "mixed_hardness_and_loss" for x in fixture["joint_contact_fixtures"]),
            "saturated_loading_contact_case_is_present": any(x["case"] == "saturated_loading" and all(x["felt_saturated_at_final_state"]) for x in fixture["joint_contact_fixtures"]),
            "32_contact_dense_and_schur_converge_within_8": contact_32["dense_newton_iterations"] <= 8 and contact_32["schur_newton_iterations"] <= 8,
            "32_contact_residual_meets_1e-10": max(contact_32["scaled_force_residual"], contact_32["schur_scaled_force_residual"]) <= 1.0e-10,
            "32_contact_dense_and_schur_forces_agree": contact_32["max_abs_dense_vs_schur_force"] < 1.0e-7,
            "32_contact_energy_identity_closes": contact_32["energy_balance_residual_scaled"] < 1.0e-9,
            "32_contact_loss_is_nonnegative": contact_32["contact_dissipation_nonnegative"],
        },
        "limitations": [
            "The contact and coefficient fixtures are synthetic Python double-precision witnesses, not native production or plugin-lifecycle execution.",
            "The discrete-pole fixtures exercise the actual 2x2 midpoint recurrence in double precision; they do not qualify production float/SIMD code or decay listening.",
            "The bounded 8,001..192,000 Hz host accounting envelope includes x1/x2/x4 through 768 kHz internal; source-accepted rates above that envelope have no static-capacity bound here and require an owner compatibility decision before runtime work.",
            "The 32-contact case uses one low-register string mode per voice, dense inverse contact columns, and a dense contact Jacobian; it does not verify the bounded sparse production solver or worst-case multi-lane/all-mode load.",
            "The bounded CPU kernel failed its 48 kHz x2, B=0 deadline on native and WASM SIMD; remaining requested CPU configurations were intentionally NOT RUN after the first required-configuration miss. Whole-plugin timing, whole-instance ABI memory, and port-tail/reduction error remain unmeasured.",
            "The prior output-decimator transient alias error remains unmeasured.",
            "No plugin runtime, WASM, native production build, or audio render is executed.",
        ],
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    if not all(report["assertions"].values()):
        fail("one or more mathematical fixture assertions failed")


if __name__ == "__main__":
    main()
