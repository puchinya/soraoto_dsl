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
    n = 1
    while mode_frequency(f1, b, n) < cutoff:
        n += 1
    return n - 1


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

    host_min, host_max = 9742, 192000  # Candidate draft domain; not approved support policy.
    internal_max = 192000
    fc_min = min(0.43 * host_min, host_min / 2.0)
    fc_max = min(0.43 * internal_max, host_max / 2.0)
    table: list[dict] = []
    for midi in range(21, 109):
        count = 1 if midi < one_to_two else (2 if midi < two_to_three else 3)
        lane_rows = []
        for lane in range(count):
            results = []
            for unison in (0.0, 1.0):
                activation = max(0.0, min(1.0, (midi - unison_start) / unison_width))
                uni = unison * activation
                key = max(0.0, min(1.0, (midi - 21.0) / 87.0))
                cents = (detune_base + detune_amount * uni) * (detune_key_base + detune_key_scale * key)
                lane_pitch = midi + offsets[lane] * cents / 100.0
                f1 = 440.0 * 2.0 ** ((lane_pitch - 69.0) / 12.0)
                profile_b = interp(refs, b_values, lane_pitch)
                b_max = profile_b / INHARMONICITY_REFERENCE
                n_high = mode_count(f1, 0.0, fc_max)
                results.append({
                    "unison": unison,
                    "lane_pitch_midi": lane_pitch,
                    "f1_hz": f1,
                    "profile_B_at_reference_snapshot": profile_b,
                    "B_max_public_control": b_max,
                    "max_mode_count_at_B0_max_cutoff": n_high,
                    "mode_count_B0_at_48k_host_x2": mode_count(f1, 0.0, 24000.0),
                    "mode_count_B0_at_192k_host_x1": mode_count(f1, 0.0, 82560.0),
                })
            max_n = max(r["max_mode_count_at_B0_max_cutoff"] for r in results)
            lane_rows.append({"lane": lane, "unison_endpoints": results, "max_mode_count_across_legal_unison_at_B0_max_cutoff": max_n})
        table.append({"midi": midi, "active_lanes": count, "lanes": lane_rows})

    selected = []
    for midi in (21, 60, 69, 84, 108):
        b = interp(refs, b_values, float(midi))
        f1 = 440.0 * 2.0 ** ((midi - 69.0) / 12.0)
        selected.append({
            "midi": midi,
            "f1_hz_lane0": f1,
            "B_reference_snapshot": b,
            "host48k_x2_cutoff_hz": 24000.0,
            "host48k_x2_mode_count_B0": mode_count(f1, 0.0, 24000.0),
            "host48k_x2_mode_count_profile_B": mode_count(f1, b, 24000.0),
            "host192k_x1_cutoff_hz": 82560.0,
            "host192k_x1_mode_count_B0": mode_count(f1, 0.0, 82560.0),
            "host192k_x1_mode_count_profile_B": mode_count(f1, b, 82560.0),
        })

    max_per_lane = max(lane["max_mode_count_across_legal_unison_at_B0_max_cutoff"] for row in table for lane in row["lanes"])
    # Pessimistic static layout: every one of 96 possible string slots reserves
    # the bass maximum, even though the actual instrument has one bass string.
    modal_floats = VOICE_MAX * LANES_PER_VOICE * max_per_lane * (MODE_STATE_FLOATS + MODE_COEFFICIENT_FLOATS)
    header_floats = VOICE_MAX * VOICE_HEADER_FLOATS
    fixed_floats = FIXED_BOARD_FLOATS + FIXED_SYMPATHETIC_FLOATS + FIXED_CONTACT_SCRATCH_FLOATS
    total_bytes = (modal_floats + header_floats + fixed_floats) * 4
    low_bass_count = 1
    low_bass_modes = mode_count(27.5, 0.0, 82560.0)
    work = {
        "32_same_MIDI21_voices_B0_at_48k_host_x2_mode_lane_updates_per_second": mode_count(27.5, 0.0, 24000.0) * VOICE_MAX * 96000,
        "32_same_MIDI21_voices_B0_at_192k_host_x1_mode_lane_updates_per_second": low_bass_modes * VOICE_MAX * 192000,
        "32_same_MIDI21_voices_reference_B0.02_at_48k_host_x2_mode_lane_updates_per_second": mode_count(27.5, 0.02, 24000.0) * VOICE_MAX * 96000,
        "32_same_MIDI21_voices_reference_B0.02_at_192k_host_x1_mode_lane_updates_per_second": mode_count(27.5, 0.02, 82560.0) * VOICE_MAX * 192000,
    }
    work.update({key.replace("mode_lane_updates_per_second", "four_lane_SIMD_vector_updates_per_second"): value // 4 for key, value in list(work.items())})
    return table, {
        "candidate_rate_domain_not_approved": {"host_integer_hz": [host_min, host_max], "oversampling": [1, 2, 4], "internal_integer_hz_max": internal_max},
        "cutoff_rule_hz": "min(0.43 * (host_rate * oversampling), host_rate / 2)",
        "minimum_candidate_cutoff_hz": fc_min,
        "maximum_candidate_cutoff_hz": fc_max,
        "strict_mode_condition": "f_n < cutoff; no fixed mode cap",
        "maximum_mode_count_per_lane": max_per_lane,
        "maximum_mode_count_witness": {"midi": 21, "B": 0.0, "f1_hz": 27.5, "cutoff_hz": 82560.0, "N": low_bass_modes, "active_strings": low_bass_count},
        "32_voice_static_float_capacity": {"modal_floats": modal_floats, "voice_header_floats": header_floats, "board_sympathetic_solver_floats": fixed_floats, "total_bytes": total_bytes, "budget_32_MiB_bytes": 32 * 1024 * 1024, "remaining_bytes": 32 * 1024 * 1024 - total_bytes},
        "active_low_bass_mode_lane_work": work,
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
            # The smallest integer internal rates that retain this board mode
            # therefore bound the maximum prewarped coupling exactly.
            candidate_rates = []
            for os_factor in (1, 2, 4):
                if os_factor == 1:
                    host = max(9742, math.floor(f / 0.43) + 1)
                else:
                    host = max(9742, math.floor(2.0 * f) + 1)
                internal = host * os_factor
                if host <= 192000 and internal <= 192000 and f < min(0.43 * internal, host / 2.0):
                    candidate_rates.append((internal, host, os_factor))
                host_max = min(192000, 192000 // os_factor)
                internal_max = host_max * os_factor
                if f < min(0.43 * internal_max, host_max / 2.0):
                    candidate_rates.append((internal_max, host_max, os_factor))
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

    for host in (9742, 192000):
        for os_factor in (1, 2, 4):
            internal = host * os_factor
            if internal > 192000:
                continue
            cutoff = min(0.43 * internal, host / 2.0)
            retained = sum(float(mode["frequency_hz"]) * max(size_scales) < cutoff for mode in sb["modes"])
            kept_min = min(kept_min, retained)
            kept_max = max(kept_max, retained)
    # The candidate cutoff is monotone in host/internal rate, so the two rate
    # endpoints give the exact retained-count range over its integer domain.

    return {
        "source": "wasm/plugins/dsp/super-synth/presets.json engine_config revision 5",
        "prewarp": "omega_c = 2 Fs_internal tan(pi f / Fs_internal)",
        "rate_domain_is_candidate_only": True,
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
    if not (cholesky_ok(mass) and cholesky_ok(a)):
        raise ArithmeticError("assembled mass or midpoint matrix is not positive definite")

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
    bound = stiffness * cap ** exponent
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
            scale = max(1.0e-9, vec_norm_inf(force), vec_norm_inf(target), bound)
            norm = vec_norm_inf(residual) / scale
            if norm <= 1.0e-14:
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
        "force_cap": bound,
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
        "contact_dissipation_nonnegative": diss_contact >= -1.0e-12,
        "recontact_policy": "v2 inactive contact does not integrate/recontact; a new strike initializes a fresh contact",
    }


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
    report = {
        "title": "Issue #7 physical-model v3 zero-audio mathematical design fixture",
        "source_sha256": sha,
        "source_revision": profile["revision"],
        "mode_inventory_summary": mode_summary,
        "board_prewarp_projection": projection,
        "independent_linear_fixture": fixture,
        "assertions": {
            "revision5_source_unchanged": True,
            "mode_cap_is_data_derived_not_fixed": mode_summary["maximum_mode_count_per_lane"] == 3002,
            "pessimistic_modal_pool_under_32MiB": mode_summary["32_voice_static_float_capacity"]["total_bytes"] < 32 * 1024 * 1024,
            "full_and_schur_recurrence_agree": fixture["max_abs_full_vs_board_schur_scaled"] < 1.0e-10,
            "energy_identity_closes": fixture["energy_balance_residual_abs"] / fixture["energy_balance_residual_scale"] < 1.0e-10,
            "contact_port_is_reciprocal": fixture["contact_port_reciprocity_residual_abs"] < 1.0e-10,
            "contact_port_is_passive": min(fixture["contact_port_mobility_quadratic_forms"]) >= -1.0e-12,
            "all_joint_contact_fixtures_converge_within_8_iterations": all(x["dense_newton_iterations"] <= 8 and x["schur_newton_iterations"] <= 8 for x in fixture["joint_contact_fixtures"]),
            "joint_contact_energy_identity_closes": max(x["energy_balance_residual_abs"] for x in fixture["joint_contact_fixtures"]) < 1.0e-9,
            "joint_contact_loss_is_nonnegative": all(x["contact_dissipation_nonnegative"] for x in fixture["joint_contact_fixtures"]),
        },
        "limitations": [
            "CPU timing and production ABI memory were not measured.",
            "The candidate rate domain is inherited from the unapproved draft and is not a product support decision.",
            "The nonlinear contact fixture is a synthetic two-contact case using rev5 soft/hard power-law endpoints; the full 32-contact worst case and production code path are not tested.",
            "Infinite-beam omitted-tail port-transfer error and output-decimator transient alias error remain unmeasured.",
            "No plugin runtime, WASM, native production build, or audio render is executed.",
        ],
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    if not all(report["assertions"].values()):
        fail("one or more mathematical fixture assertions failed")


if __name__ == "__main__":
    main()
