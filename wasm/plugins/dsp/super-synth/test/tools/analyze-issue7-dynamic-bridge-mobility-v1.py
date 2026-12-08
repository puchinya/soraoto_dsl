#!/usr/bin/env python3
"""Zero-render small-signal bridge-mobility discriminator for Issue #7."""
from __future__ import annotations

import argparse
import cmath
import hashlib
import importlib.util
import json
import math
import platform
import subprocess
import sys
from pathlib import Path


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[5]
CHECKER_PATH = HERE / "verify-issue7-r13-ap6-reconstruction.py"
CHECKER_SPEC = importlib.util.spec_from_file_location("issue7_r13_checker", CHECKER_PATH)
CHECKER = importlib.util.module_from_spec(CHECKER_SPEC)
CHECKER_SPEC.loader.exec_module(CHECKER)

TAU = 2.0 * math.pi
SAMPLE_VELOCITY = 0.5
HARMONICS = tuple(range(1, 9))
ROOT_GRID_TOLERANCE_HZ = 1.0e-4
CHARACTERISTIC_TOLERANCE = 1.0e-8
MATRIX_TOLERANCE = 1.0e-9
ENERGY_TOLERANCE = 1.0e-9
SYMPATHETIC_GROUP_SKIP_ENERGY = 1.0e-8
MATRIX_ASSEMBLY_STATUS = "ALGEBRAIC_CONSISTENCY_ONLY_SHARED_BOARD_MOBILITY"
MOVING_BOARD_PARITY_STATUS = "NOT_EVALUATED_ACTIVE_SYMPATHETIC_GROUP_GATING_NOT_MODELED"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def finite(value: float, label: str) -> float:
    result = float(value)
    require(math.isfinite(result), f"{label} must be finite")
    return result


def solve_junction(impedances: list[float], incident: list[float],
                   board_velocity: float, mobility: float) -> dict:
    require(len(impedances) in (1, 2, 3) and len(incident) == len(impedances),
            "junction needs one, two, or three matched active ports")
    zi = [finite(value, "string impedance") for value in impedances]
    ai = [finite(value, "incident velocity") for value in incident]
    vb = finite(board_velocity, "board velocity")
    mu = finite(mobility, "normalized mobility")
    require(all(value > 0.0 for value in zi), "string impedances must be positive")
    require(mu > 0.0, "normalized mobility must be positive")
    zsum = sum(zi)
    y0 = mu / zsum
    zb = 1.0 / y0
    vbridge = (2.0 * sum(z * a for z, a in zip(zi, ai)) + zb * vb) / (zsum + zb)
    force = zb * (vbridge - vb)
    reflected = [vbridge - value for value in ai]
    string_power = sum(z * (a * a - b * b)
                       for z, a, b in zip(zi, ai, reflected))
    bridge_power = force * vbridge
    split_power = force * force / zb + force * vb
    return {"zsum": zsum, "y0": y0, "zb": zb, "vbridge": vbridge,
            "force": force, "reflected": reflected,
            "stringPower": string_power, "bridgePower": bridge_power,
            "powerSplit": split_power}


def validate_branch(omega: float, zeta: float, stiffness: float) -> tuple[float, float, float]:
    omega = finite(omega, "branch omega")
    zeta = finite(zeta, "branch damping ratio")
    stiffness = finite(stiffness, "branch stiffness")
    require(omega > 0.0, "branch omega must be positive")
    require(zeta >= 0.0, "branch damping ratio cannot be negative")
    require(stiffness >= 0.0, "branch stiffness cannot be negative")
    return omega, zeta, stiffness


def advance_branch(x: float, w: float, force0: float, force1: float,
                   dt: float, omega: float, zeta: float,
                   stiffness: float) -> tuple[float, float]:
    x, w = finite(x, "branch position"), finite(w, "branch velocity")
    force0, force1 = finite(force0, "branch force"), finite(force1, "branch force")
    dt = finite(dt, "time step")
    omega, zeta, stiffness = validate_branch(omega, zeta, stiffness)
    require(dt > 0.0, "time step must be positive")
    if stiffness == 0.0:
        return x, w
    rhs_x = x + 0.5 * dt * w
    rhs_w = (1.0 - dt * zeta * omega) * w - 0.5 * dt * omega * omega * x \
        + 0.5 * dt * stiffness * (force0 + force1)
    denominator = 1.0 + dt * zeta * omega + 0.25 * dt * dt * omega * omega
    w1 = (rhs_w - 0.5 * dt * omega * omega * rhs_x) / denominator
    x1 = rhs_x + 0.5 * dt * w1
    require(math.isfinite(x1) and math.isfinite(w1), "branch state update became non-finite")
    return x1, w1


def branch_step_balance(x: float, w: float, force0: float, force1: float,
                        dt: float, y0: float, omega: float,
                        zeta: float, stiffness: float) -> dict:
    x1, w1 = advance_branch(x, w, force0, force1, dt, omega, zeta, stiffness)
    if stiffness == 0.0:
        return {"x1": x1, "w1": w1, "energyResidual": 0.0}
    xm, wm = 0.5 * (x + x1), 0.5 * (w + w1)
    fm = 0.5 * (force0 + force1)
    e0 = (w * w + omega * omega * x * x) / (2.0 * stiffness)
    e1 = (w1 * w1 + omega * omega * x1 * x1) / (2.0 * stiffness)
    delta_energy = ((w1 - w) * (w1 + w) +
                    omega * omega * (x1 - x) * (x1 + x)) / (2.0 * stiffness)
    measured = fm * (y0 * fm + wm)
    expected = y0 * fm * fm + 2.0 * zeta * omega * wm * wm / stiffness + delta_energy / dt
    scale = max(1.0e-12, abs(measured) + abs(expected))
    return {"x1": x1, "w1": w1, "energyBefore": e0, "energyAfter": e1,
            "forceMidpoint": fm, "velocityMidpoint": wm,
            "measuredPower": measured, "expectedPower": expected,
            "energyDelta": delta_energy,
            "energyResidual": abs(measured - expected) / scale}


def branch_open_loop_poles(rate: int, omega: float, zeta: float) -> list[dict]:
    omega, zeta, _ = validate_branch(omega, zeta, 1.0)
    require(zeta < 1.0, "isolated branch pole formula requires an underdamped branch")
    dt = 1.0 / float(rate)
    damped = omega * math.sqrt(1.0 - zeta * zeta)
    poles = []
    for sign in (-1.0, 1.0):
        continuous = complex(-zeta * omega, sign * damped)
        discrete = (1.0 + 0.5 * dt * continuous) / (1.0 - 0.5 * dt * continuous)
        poles.append({"real": discrete.real, "imag": discrete.imag,
                      "radius": abs(discrete), "stable": abs(discrete) < 1.0})
    return poles


def branch_energy_check(rate: int, y0: float, omega: float,
                        zeta: float, stiffness: float) -> dict:
    result = branch_step_balance(x=1.0e-4, w=-0.17, force0=0.37, force1=-0.21,
                                 dt=1.0 / rate, y0=y0, omega=omega,
                                 zeta=zeta, stiffness=stiffness)
    require(result["energyResidual"] <= ENERGY_TOLERANCE,
            f"midpoint energy identity residual exceeds {ENERGY_TOLERANCE}")
    x1, w1 = advance_branch(1.0e-4, -0.17, 0.0, 0.0, 1.0 / rate,
                            omega, zeta, stiffness)
    before = (0.17**2 + omega**2 * (1.0e-4)**2) / (2.0 * stiffness)
    after = (w1*w1 + omega**2*x1*x1) / (2.0 * stiffness)
    require(after < before, "zero-force midpoint branch did not dissipate energy")
    return {"arbitraryForceState": result, "zeroForceEnergyBefore": before,
            "zeroForceEnergyAfter": after, "zeroForceEnergyDecreased": True}


def branch_admittance(frequency_hz: complex, rate: int, y0: float,
                      omega: float, zeta: float, stiffness: float) -> complex:
    omega, zeta, stiffness = validate_branch(omega, zeta, stiffness)
    y0 = finite(y0, "baseline mobility")
    require(y0 > 0.0, "baseline mobility must be positive")
    if stiffness == 0.0:
        return 0j
    f = complex(frequency_hz)
    require(math.isfinite(f.real) and math.isfinite(f.imag), "frequency must be finite")
    z = cmath.exp(1j * TAU * f / float(rate))
    sd = 2.0 * float(rate) * (z - 1.0) / (z + 1.0)
    s = sd
    return stiffness * s / (s * s + 2.0 * zeta * omega * s + omega * omega)


def zone_weights(key: float, zones: dict) -> tuple[float, float, float]:
    key = min(1.0, max(0.0, float(key)))
    bass = 1.0 - min(1.0, max(0.0,
        (key - zones["bass_to_tenor_start"]) /
        (zones["bass_to_tenor_end"] - zones["bass_to_tenor_start"])))
    treble = min(1.0, max(0.0,
        (key - zones["tenor_to_treble_start"]) /
        (zones["tenor_to_treble_end"] - zones["tenor_to_treble_start"])))
    mid = 1.0 - bass - treble
    if key < zones["low_bass_gate_end"]:
        gate = min(1.0, max(0.0,
            (key - zones["low_bass_gate_start"]) /
            (zones["low_bass_gate_end"] - zones["low_bass_gate_start"])))
        mid *= gate
        bass = 1.0 - mid
        treble = 0.0
    return bass, mid, treble


def resonator_coefficients(hz: float, rate: int, q: float) -> tuple[float, float]:
    normalized = min(0.43, max(0.00001, float(hz) / float(rate)))
    if normalized < 0.22:
        x = math.pi * normalized
        x2, x4 = x * x, x * x * x * x
        denominator = 105.0 - 45.0 * x2 + 6.0 * x4
        g = x * (105.0 - 10.0 * x2 + x4) / denominator
        g = min(7.0, max(0.0001, g))
    else:
        g = math.tan(math.pi * normalized)
        g = min(7.0, max(0.0001, g))
    damping = 1.0 / min(2400.0, max(0.55, q))
    return g, 1.0 / (1.0 + g * (g + damping))


def resonator_transfer(z: complex, g: float, a1: float) -> complex:
    numerator = a1 * g * (z * z - 1.0)
    denominator = z * z + 2.0 * a1 * (g * g - 1.0) * z + 2.0 * a1 * (1.0 + g * g) - 1.0
    require(abs(denominator) > 1.0e-30, "resonator transfer denominator is singular")
    return numerator / denominator


def interpolate_table(midi: float, pitches: list[float], values: list[float]) -> float:
    if midi <= pitches[0]:
        return values[0]
    if midi >= pitches[-1]:
        return values[-1]
    for index in range(len(pitches) - 1):
        if pitches[index] <= midi <= pitches[index + 1]:
            fraction = (midi - pitches[index]) / (pitches[index + 1] - pitches[index])
            return values[index] + fraction * (values[index + 1] - values[index])
    raise ValueError("reference table interpolation failed")


class ExistingGrandFeedback:
    """Linearized board approximation; sympathetic source group gating is omitted."""

    def __init__(self, preset: dict, pitch: int, rate: int):
        cfg = preset["engine_config"]
        self.pitch = int(pitch)
        self.rate = int(rate)
        self.key = min(1.0, max(0.0, (self.pitch - 21.0) / 87.0))
        self.zones = cfg["zones"]
        self.weights = zone_weights(self.key, self.zones)
        sb = cfg["soundboard"]
        size = float(preset["piano_soundboard_size"])
        size_scale = sb["size_scale_min"] + size * (sb["size_scale_max"] - sb["size_scale_min"])
        self.board_modes = []
        for mode in sb["modes"]:
            hz = min(rate * 0.43, max(20.0, mode["frequency_hz"] * size_scale))
            g, a1 = resonator_coefficients(hz, rate, mode["q"])
            self.board_modes.append((g, a1, mode))
        self.feedback_scale = [float(x) for x in sb["feedback_scale"]]

        sy = cfg["sympathetic"]
        string = cfg["string"]
        self.symp_modes = []
        for midi in range(21, 109):
            b = interpolate_table(midi, string["reference_pitches"], string["inharmonicity_b"])
            f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
            for mode_index in range(2):
                ratio = 1.0 if mode_index == 0 else sy["second_mode_ratio"] * (
                    1.0 + sy["second_mode_inharmonicity_scale"] * b)
                hz = min(rate * 0.43, max(20.0, f0 * ratio))
                undamped = midi == self.pitch
                q = sy["q_undamped"][mode_index] if undamped else sy["q_damped"][mode_index]
                gain = sy["gain_undamped"][mode_index] if undamped else sy["gain_damped"][mode_index]
                g, a1 = resonator_coefficients(hz, rate, q)
                weights = zone_weights((midi - 21.0) / 87.0, self.zones)
                self.symp_modes.append((g, a1, float(gain), weights,
                                        float(sy["excitation_gain"]),
                                        float(sy["return_gain"])))
        self.sympathetic_mix = float(preset["piano_sympathetic"])
        self.master_gain = float(preset["master_gain"])
        # AP4 has no velocity axis. Freeze the source's velocity-dependent
        # bridge-radiation term at one declared midrange linearization value.
        br = cfg["bridge"]
        self.bridge_diff_gain = (
            br["radiation_diff_base_bass"] + self.key *
            (br["radiation_diff_base_treble"] - br["radiation_diff_base_bass"]) +
            br["radiation_diff_velocity2"] * SAMPLE_VELOCITY ** 2 -
            br["radiation_diff_key_velocity3"] * self.key * SAMPLE_VELOCITY ** 3)

    @property
    def production_parity_status(self) -> str:
        return MOVING_BOARD_PARITY_STATUS

    def mobility(self, frequency_hz: complex) -> complex:
        z = cmath.exp(1j * TAU * complex(frequency_hz) / self.rate)
        q = 1.0 / z
        vector = self.weights
        h_feedback = [[0j for _ in range(3)] for _ in range(3)]
        for g, a1, mode in self.board_modes:
            h = resonator_transfer(z, g, a1)
            mode_zone = (mode["zone_b"], mode["zone_m"], mode["zone_t"])
            mode_feedback = (mode["feedback_b"], mode["feedback_m"], mode["feedback_t"])
            for out_zone in range(3):
                for in_zone in range(3):
                    h_feedback[out_zone][in_zone] += (
                        self.feedback_scale[out_zone] * mode_feedback[out_zone] * h * mode_zone[in_zone])

        h_symp = [[0j for _ in range(3)] for _ in range(3)]
        for g, a1, gain, weights, excitation_gain, return_gain in self.symp_modes:
            h = resonator_transfer(z, g, a1) * gain * excitation_gain * return_gain * self.sympathetic_mix
            for out_zone in range(3):
                for in_zone in range(3):
                    h_symp[out_zone][in_zone] += h * weights[out_zone] * weights[in_zone]

        # e[n] = bridge_drive[n] + sympathetic_return[n-1]; the returned
        # soundboard velocity is also read by contact one internal sample later.
        loop = [[(1.0 if i == j else 0.0) - q * h_symp[i][j]
                 for j in range(3)] for i in range(3)]
        resolved = solve_3x3(loop, list(vector))
        mixed_feedback = sum(vector[z] * sum(h_feedback[z][j] * resolved[j]
                                             for j in range(3)) for z in range(3))
        bridge_difference = 1.0 + self.bridge_diff_gain * (1.0 - q)
        voice_amplitude = self.master_gain  # held envelope and expression are both 1
        return q * self.sympathetic_mix * voice_amplitude * bridge_difference * mixed_feedback


def solve_3x3(matrix: list[list[complex]], rhs: list[complex]) -> list[complex]:
    # Small deterministic Gaussian elimination with partial pivoting.
    a = [list(row) + [rhs[i]] for i, row in enumerate(matrix)]
    n = len(rhs)
    for column in range(n):
        pivot = max(range(column, n), key=lambda row: abs(a[row][column]))
        require(abs(a[pivot][column]) > 1.0e-24, "board/sympathetic feedback matrix is singular")
        a[column], a[pivot] = a[pivot], a[column]
        scale = a[column][column]
        a[column] = [item / scale for item in a[column]]
        for row in range(n):
            if row == column:
                continue
            factor = a[row][column]
            a[row] = [a[row][j] - factor * a[column][j] for j in range(n + 1)]
    return [a[i][-1] for i in range(n)]


def source_sympathetic_group_should_step(active_lanes: int, state_energy: float) -> bool:
    """Mirror plugin.c's group skip predicate for a focused source-gate fixture."""
    return bool(active_lanes) or float(state_energy) >= SYMPATHETIC_GROUP_SKIP_ENERGY


def classify_stability_terminal(poles: list[dict], epsilon: float = 1.0e-9) -> str:
    """Reject on one verified unstable pole; incomplete evidence stays inconclusive."""
    for pole in poles:
        radius = pole.get("poleRadius")
        if (pole.get("poleIdentityVerified") is True and
                pole.get("numericallyResolvedWithinModel") is True and
                pole.get("independentVerificationPassed") is True and
                pole.get("recurrenceParityVerified") is True and
                isinstance(radius, (int, float)) and math.isfinite(radius) and
                radius > 1.0 + epsilon):
            return "REJECTED"
    return "INCONCLUSIVE"


def product(left: list[list[complex]], right: list[list[complex]]) -> list[list[complex]]:
    n = len(left)
    return [[sum(left[i][k] * right[k][j] for k in range(n)) for j in range(n)]
            for i in range(n)]


def determinant(matrix: list[list[complex]]) -> complex:
    if len(matrix) == 1:
        return matrix[0][0]
    if len(matrix) == 2:
        return matrix[0][0] * matrix[1][1] - matrix[0][1] * matrix[1][0]
    if len(matrix) == 3:
        return (matrix[0][0] * (matrix[1][1] * matrix[2][2] - matrix[1][2] * matrix[2][1])
                - matrix[0][1] * (matrix[1][0] * matrix[2][2] - matrix[1][2] * matrix[2][0])
                + matrix[0][2] * (matrix[1][0] * matrix[2][1] - matrix[1][1] * matrix[2][0]))
    raise ValueError("only one-, two-, and three-lane determinants are supported")


def dynamic_matrix(model, prepared, frequency_hz: complex, candidate: dict,
                   tuning: list[float], branch: tuple[float, float, float] | None,
                   board: ExistingGrandFeedback | None,
                   alternate_lane_assembly: bool = False) -> list[list[complex]]:
    params = prepared.params()
    freq = complex(frequency_hz)
    q = cmath.exp(-1j * TAU * freq / prepared.rate)
    z = 1.0 / q
    y0 = float(params["mu"]) / float(params["zsum"])
    y_extra = 0j
    if branch is not None:
        omega, zeta, stiffness = branch
        y_extra = branch_admittance(freq, prepared.rate, y0, omega, zeta, stiffness)
    if board is not None:
        y_extra += board.mobility(freq)
    total_y = y0 + y_extra
    denominator = 1.0 + float(params["zsum"]) * total_y
    require(abs(denominator) > 1.0e-24, "bridge mobility denominator is singular")
    lam = 2.0 * total_y / denominator

    ha, hb, qa, qb = [], [], [], []
    for lane_index, lane in enumerate(params["lanes"]):
        if alternate_lane_assembly:
            rings = prepared.geometry()["rings"][lane_index]
            def fd(meta):
                length = int(meta["integerLength"])
                a = float(meta["fractionalAllpassA"])
                return (q ** (length - 1)) * (a + q) / (1.0 + a * q)
            h_a, h_b = fd(rings["A"]), fd(rings["B"])
            fa = (1.0 - float(params["hfA"])) + float(params["hfA"]) * (
                float(params["aa"]) / (1.0 - (1.0 - float(params["aa"])) * q))
            fb = (1.0 - float(params["hfB"])) + float(params["hfB"]) * (
                float(params["ab"]) / (1.0 - (1.0 - float(params["ab"])) * q))
            disp = (q - float(candidate["a"])) / (1.0 - float(candidate["a"]) * q)
            order = int(candidate["_order"])
            ap_sections = [(candidate["ap2_k1"], candidate["ap2_k2"])]
            if order == 6:
                ap_sections.append((candidate["ap2b_k1"], candidate["ap2b_k2"]))
            for k1, k2 in ap_sections:
                a1 = float(k1) * (1.0 + float(k2))
                disp *= (q * q + a1 * q + float(k2)) / (1.0 + a1 * q + float(k2) * q * q)
            kval = float(tuning[lane_index] if len(tuning) > 1 else tuning[0])
            disp *= (kval + q) / (1.0 + kval * q)
            qa.append(-float(params["lossA"]) * fa * disp)
            qb.append(float(params["lossB"]) * fb * disp)
        else:
            h_a, _ = model.R.frac_delay_unbounded(lane["delayA"], q, None)
            h_b, _ = model.R.frac_delay_unbounded(lane["delayB"], q, None)
            fa = (1.0 - params["hfA"]) + params["hfA"] * model.M.lowpass(params["aa"], q)
            fb = (1.0 - params["hfB"]) + params["hfB"] * model.M.lowpass(params["ab"], q)
            kval = tuning[lane_index] if len(tuning) > 1 else tuning[0]
            disp = model.coeff_section(candidate, q) * model.M.tuning_allpass(kval, q)
            qa.append(-params["lossA"] * fa * disp)
            qb.append(params["lossB"] * fb * disp)
        ha.append(h_a)
        hb.append(h_b)

    n = int(params["count"])
    impedances = [float(lane["zi"]) for lane in params["lanes"]]
    bridge = [[lam * impedances[k] - (1.0 if i == k else 0.0)
               for k in range(n)] for i in range(n)]
    matrix_a = [[ha[i] * ha[i] * qa[i] if i == j else 0j for j in range(n)]
                for i in range(n)]
    matrix_b = [[hb[i] * qb[i] * bridge[i][k] * hb[k]
                 for k in range(n)] for i in range(n)]
    return product(matrix_b, matrix_a)


def normalized_matrix_delta(left: list[list[complex]], right: list[list[complex]]) -> float:
    return max(abs(left[i][j] - right[i][j]) / (1.0 + abs(left[i][j]))
               for i in range(len(left)) for j in range(len(left)))


def characteristic_residual(matrix: list[list[complex]]) -> float:
    n = len(matrix)
    identity_minus = [[(1.0 if i == j else 0.0) - matrix[i][j]
                       for j in range(n)] for i in range(n)]
    denom = 1.0 + sum(abs(value) for row in identity_minus for value in row) ** n
    return abs(determinant(identity_minus)) / denom


def complex_pole(model, prepared, frequency_seed: float, candidate: dict,
                 tuning: list[float], branch, board,
                 alternate_lane_assembly: bool = False,
                 imaginary_seed: float | None = None,
                 eigen_branch: int | None = None) -> dict:
    def matrix_at(freq: complex) -> list[list[complex]]:
        return dynamic_matrix(model, prepared, freq, candidate, tuning,
                              branch, board,
                              alternate_lane_assembly=alternate_lane_assembly)

    def characteristic(freq: complex, reference: complex | None = None) -> complex:
        matrix = matrix_at(freq)
        if eigen_branch is None:
            identity_minus = [[(1.0 if i == j else 0.0) - value
                               for j, value in enumerate(row)]
                              for i, row in enumerate(matrix)]
            return determinant(identity_minus)
        values = model.eigen_oracle(matrix)
        selected = min(values, key=lambda value: abs(value - reference)) if reference is not None \
            else sorted(model.eigen_oracle(matrix_at(0.0)), key=cmath.phase)[eigen_branch]
        return selected - 1.0

    initial_imaginary = (max(0.01, abs(float(frequency_seed)) * 1.0e-3)
                         if imaginary_seed is None else finite(imaginary_seed, "pole imaginary seed"))
    freq = complex(float(frequency_seed), initial_imaginary)
    if eigen_branch is None:
        reference = None
    else:
        initial_values = sorted(model.eigen_oracle(matrix_at(0.0)), key=cmath.phase)
        at_seed = model.eigen_oracle(matrix_at(float(frequency_seed)))
        reference = model.best_assignment(initial_values, at_seed)[eigen_branch]
    converged = False
    for iteration in range(80):
        value = characteristic(freq, reference)
        step_size = max(1.0e-5, abs(freq) * 1.0e-7)
        derivative = (characteristic(freq + step_size, value + 1.0) -
                      characteristic(freq - step_size, value + 1.0)) / (2.0 * step_size)
        if abs(derivative) < 1.0e-24:
            break
        delta = value / derivative
        if abs(delta) > max(100.0, prepared.rate * 0.01):
            delta *= max(100.0, prepared.rate * 0.01) / abs(delta)
        freq -= delta
        if eigen_branch is not None:
            selected = characteristic(freq, value + 1.0) + 1.0
            reference = selected
        if abs(delta) <= 1.0e-9 and abs(characteristic(freq, reference)) <= CHARACTERISTIC_TOLERANCE:
            converged = True
            break
    matrix = matrix_at(freq)
    residual = characteristic_residual(matrix)
    z_pole = cmath.exp(1j * TAU * freq / prepared.rate)
    stable = abs(z_pole) < 1.0
    decay = -prepared.rate * math.log(abs(z_pole)) if abs(z_pole) > 0.0 else math.inf
    hz = abs(cmath.phase(z_pole)) * prepared.rate / TAU
    q_value = math.pi * hz / decay if decay > 0.0 else None
    return {"converged": converged, "iterations": iteration + 1,
            "frequencyRealHz": freq.real, "frequencyImagHz": freq.imag,
            "poleRadius": abs(z_pole), "stable": stable,
            "frequencyHz": hz, "decayPerSecond": decay, "Q": q_value,
            "characteristicResidual": residual}


def roots_summary(model, prepared, candidate: dict, tuning: list[float], branch,
                  board: ExistingGrandFeedback | None,
                  saved_baseline: dict | None = None) -> dict:
    matrix_fn = lambda p, f, c, t: dynamic_matrix(model, p, f, c, t, branch, board)
    roots = model.ordered_roots_prepared(prepared, candidate, tuning, matrix_fn,
                                         model.eigen_oracle)
    params = prepared.params()
    count = int(params["count"])
    require(roots["gridConverged"], "ordered root grid did not converge")
    require(roots["phaseMonotonicityViolations"] == 0,
            "ordered root phase is not monotone")
    root_rows = []
    poles = []
    for family in roots["families"]:
        require(int(family["n"]) in HARMONICS, "unexpected harmonic family")
        require(len(family["rootHzs"]) == count,
                f"H{family['n']}: expected {count} roots, got {len(family['rootHzs'])}")
        require(all(branch_info["crossingCount"] == 1 and
                    branch_info["phaseResidualRad"] is not None
                    for branch_info in family["branches"]),
                f"H{family['n']}: ambiguous or missing phase crossing")
        ordered_poles = []
        branch_roots = sorted(family["branches"], key=lambda item: int(item["branch"]))
        for branch_info in branch_roots:
            branch_index = int(branch_info["branch"])
            root_hz = float(branch_info["rootHz"])
            pole = complex_pole(model, prepared, root_hz, candidate, tuning,
                                branch, board, eigen_branch=branch_index)
            alternate_lane_matrix_value = dynamic_matrix(
                model, prepared, complex(pole["frequencyRealHz"], pole["frequencyImagHz"]),
                candidate, tuning, branch, board, alternate_lane_assembly=True)
            oracle_matrix_value = dynamic_matrix(
                model, prepared, complex(pole["frequencyRealHz"], pole["frequencyImagHz"]),
                candidate, tuning, branch, board)
            matrix_delta = normalized_matrix_delta(oracle_matrix_value, alternate_lane_matrix_value)
            pole["eigenBranchIndex"] = branch_index
            pole["realRootHzSeed"] = root_hz
            pole["matrixAssemblyConsistencyRelativeDelta"] = matrix_delta
            pole["matrixAssemblyStatus"] = MATRIX_ASSEMBLY_STATUS
            pole["numericallyResolvedWithinModel"] = (
                pole["converged"] and
                pole["characteristicResidual"] <= CHARACTERISTIC_TOLERANCE and
                matrix_delta <= MATRIX_TOLERANCE)
            pole["poleIdentityVerified"] = False
            pole["independentVerificationPassed"] = False
            pole["recurrenceParityVerified"] = False
            pole["stabilityVerdictEligibility"] = "NOT_INDEPENDENTLY_VERIFIED"
            if not pole["numericallyResolvedWithinModel"]:
                reasons = []
                if not pole["converged"]:
                    reasons.append("complex Newton solve did not converge")
                if pole["characteristicResidual"] > CHARACTERISTIC_TOLERANCE:
                    reasons.append("characteristic residual exceeds tolerance")
                if matrix_delta > MATRIX_TOLERANCE:
                    reasons.append("alternate lane-matrix assembly consistency delta exceeds tolerance")
                pole["resolutionFailure"] = "; ".join(reasons)
                pole["frequencyHz"] = None
                pole["decayPerSecond"] = None
                pole["Q"] = None
                pole["poleRadius"] = None
                pole["stable"] = None
            ordered_poles.append(pole)
            poles.append(pole)
        ambiguous_pairs = []
        for left_index, left_pole in enumerate(ordered_poles):
            for right_pole in ordered_poles[left_index + 1:]:
                if not left_pole["numericallyResolvedWithinModel"] or not right_pole["numericallyResolvedWithinModel"]:
                    ambiguous_pairs.append([left_pole["eigenBranchIndex"],
                                            right_pole["eigenBranchIndex"]])
                    continue
                separation = math.hypot(
                    left_pole["frequencyRealHz"] - right_pole["frequencyRealHz"],
                    left_pole["frequencyImagHz"] - right_pole["frequencyImagHz"])
                if separation <= 1.0e-7:
                    ambiguous_pairs.append([left_pole["eigenBranchIndex"],
                                            right_pole["eigenBranchIndex"]])
        root_rows.append({"harmonic": int(family["n"]),
                          "targetHz": float(family["targetHz"]),
                          "signedPitchResidualCents": [
                              1200.0 * math.log2(float(root) / float(family["targetHz"]))
                              for root in family["rootHzs"]],
                          "rootHz": [float(root) for root in family["rootHzs"]],
                          "phaseCrossings": [int(item["crossingCount"])
                                             for item in family["branches"]],
                          "phaseResidualRad": [float(item["phaseResidualRad"])
                                                for item in family["branches"]],
                          "complexPoles": ordered_poles,
                          "ambiguousComplexPolePairs": ambiguous_pairs})
    if saved_baseline is not None:
        saved_families = saved_baseline["families"]
        require([int(x["n"]) for x in saved_families] ==
                [int(x["n"]) for x in roots["families"]],
                "baseline R13 harmonic families changed")
        baseline_delta = max(
            (abs(float(a) - float(b)) for saved, current in zip(saved_families, roots["families"])
             for a, b in zip(saved["rootHzs"], current["rootHzs"])), default=0.0)
        require(baseline_delta <= ROOT_GRID_TOLERANCE_HZ,
                f"baseline does not match R13 roots: {baseline_delta} Hz")
    else:
        baseline_delta = None
    all_modeled_poles_resolved = all(
        not family["ambiguousComplexPolePairs"] and
        all(pole["numericallyResolvedWithinModel"] for pole in family["complexPoles"])
        for family in root_rows)
    all_observed_stable = (all_modeled_poles_resolved and
                           all(item["stable"] is True for item in poles))
    return {"rootGridPoints": roots["gridPoints"],
            "rootGridConverged": roots["gridConverged"],
            "gridRootDeltaHz": roots["gridRootDeltaHz"],
            "maxAdjacentPhaseStepRad": roots["maxAdjacentPhaseStepRad"],
            "phaseMonotonicityViolations": roots["phaseMonotonicityViolations"],
            "baselineR13MaxRootDeltaHz": baseline_delta,
            "allModeledH1H8PoleSolvesResolved": all_modeled_poles_resolved,
            "allComputedH1H8PoleRadiiBelowOne": all_observed_stable,
            "solverBranchCollisionOrUnresolvedPairs": [
                {"harmonic": family["harmonic"], "branches": pair}
                for family in root_rows for pair in family["ambiguousComplexPolePairs"]],
            "fullCoupledPoleCoverage": False,
            "stabilityStatus": classify_stability_terminal(poles),
            "stabilityLimit": "H1-H8 lane roots are checked; complete Nyquist, soundboard, sympathetic, and delay-state pole enumeration is not established.",
            "families": root_rows,
            "maxCharacteristicResidual": max(item["characteristicResidual"] for item in poles),
            "maxMatrixAssemblyConsistencyRelativeDelta": max(
                item["matrixAssemblyConsistencyRelativeDelta"] for item in poles),
            "matrixAssemblyStatus": MATRIX_ASSEMBLY_STATUS,
            "allObservedPoleRadiiBelowOne": all_observed_stable}


def config_deltas(baseline: dict, candidate: dict) -> list[dict]:
    baseline_families = baseline["families"]
    candidate_families = candidate["families"]
    require([row["harmonic"] for row in baseline_families] ==
            [row["harmonic"] for row in candidate_families],
            "baseline/candidate harmonic coverage differs")
    deltas = []
    for old, new in zip(baseline_families, candidate_families):
        require(len(old["rootHz"]) == len(new["rootHz"]),
                f"H{old['harmonic']}: unpaired candidate root")
        root_deltas = [{
            "rootIndexInSortedFamily": index,
            "baselineRootHz": old_root,
            "candidateRootHz": new_root,
            "rootDeltaHz": new_root - old_root,
            "signedPitchResidualDeltaCents": (
                new["signedPitchResidualCents"][index] -
                old["signedPitchResidualCents"][index]),
        } for index, (old_root, new_root) in enumerate(zip(old["rootHz"], new["rootHz"]))]
        deltas.append({"harmonic": old["harmonic"], "rootSetDeltas": root_deltas,
                       "complexPolePairing": "NOT_ESTABLISHED_MODAL_IDENTITY",
                       "complexPoleComparisonStatus": "NOT_EVALUATED",
                       "complexPoleDeltas": [],
                       "complexPoleReason": (
                           "eigenBranchIndex is a zero-frequency solver seed, not a "
                           "continuation-based identity across baseline and candidate models")})
    return deltas


def expected_rows() -> set[tuple[int, int, float]]:
    return CHECKER.expected_ap4_default_keys()


def load_model_and_preset(package: Path):
    model = CHECKER.load_r13_module(package)
    source = package / "deps/source-snapshot/wasm/plugins/dsp/super-synth/presets.json"
    presets = json.loads(source.read_text(encoding="utf-8"))
    preset = presets["concert_grand"]
    require(preset["engine_config"]["kind"] == "grand_piano_v1",
            "pinned preset is not the expected grand piano model")
    return model, preset, source


def output_path_allowed(path: Path, protected: list[Path]) -> Path:
    target = path.expanduser().resolve()
    require(not target.exists(), f"refusing to overwrite existing output: {target}")
    for root in protected:
        resolved = root.resolve()
        require(target != resolved and resolved not in target.parents,
                f"refusing canonical/frozen or input-package output path: {target}")
    require(target.parent.is_dir(), f"output parent directory does not exist: {target.parent}")
    return target


def analyze(package: Path, archive: Path, dependency_dir: Path) -> dict:
    input_manifest = CHECKER.verify_archive_and_artifacts(package, archive)
    input_manifest.update(CHECKER.verify_receipt(package, dependency_dir))
    model, preset, preset_path = load_model_and_preset(package)
    ap4_rows = json.loads((package / "results/ap4-final.json").read_text(encoding="utf-8"))
    ap4 = [row for row in ap4_rows if float(row["Bfraction"]) == 1.0]
    ap4_map = CHECKER.validate_ap4_default_rows(ap4)
    require(set(ap4_map) == expected_rows(), "AP4 key set drifted from the approved 30-row matrix")

    omega = TAU * 1000.0
    zeta = 0.1
    row_results = []
    for index, (key, row) in enumerate(sorted(ap4_map.items()), start=1):
        reconstructed = CHECKER.reconstruct_row(model, row, 4, f"AP4 {key}")
        prepared = reconstructed["prepared"]
        params = prepared.params()
        y0 = float(params["mu"]) / float(params["zsum"])
        stiffness = 2.0 * zeta * omega * y0
        branch = (omega, zeta, stiffness)
        branch_zero = (omega, zeta, 0.0)
        board = ExistingGrandFeedback(preset, key[0], key[1])
        saved_roots = reconstructed["recomputed"]["orderedRoots"]
        candidate = reconstructed["recomputed"]["candidate"]
        tuning = reconstructed["recomputed"]["tuning"]
        baseline_stationary = roots_summary(
            model, prepared, candidate, tuning, None, None, saved_baseline=saved_roots)
        candidate_stationary = roots_summary(model, prepared, candidate, tuning, branch, None)
        baseline_moving = roots_summary(model, prepared, candidate, tuning, None, board)
        candidate_moving = roots_summary(model, prepared, candidate, tuning, branch, board)
        stationary_delta = config_deltas(baseline_stationary, candidate_stationary)
        moving_delta = config_deltas(baseline_moving, candidate_moving)
        for moving_config in (baseline_moving, candidate_moving):
            moving_config["evaluationStatus"] = "NOT_EVALUATED_FOR_PRODUCTION_PARITY"
            moving_config["productionParityStatus"] = board.production_parity_status
            moving_config["retainedNumbersUse"] = "EXPLORATORY_APPROXIMATION_ONLY"
        baseline_roots = [root for family in saved_roots["families"]
                          for root in family["rootHzs"]]
        k0_stationary_delta = max((normalized_matrix_delta(
            dynamic_matrix(model, prepared, root, candidate, tuning, None, None),
            dynamic_matrix(model, prepared, root, candidate, tuning, branch_zero, None))
            for root in baseline_roots), default=0.0)
        k0_moving_delta = max((normalized_matrix_delta(
            dynamic_matrix(model, prepared, root, candidate, tuning, None, board),
            dynamic_matrix(model, prepared, root, candidate, tuning, branch_zero, board))
            for root in baseline_roots), default=0.0)
        require(k0_stationary_delta <= 1.0e-12 and k0_moving_delta <= 1.0e-12,
                "k=0 did not reproduce baseline scattering matrices")
        energy_check = branch_energy_check(key[1], y0, omega, zeta, stiffness)
        board_mobility = board.mobility(1000.0)
        branch_poles = branch_open_loop_poles(key[1], omega, zeta)
        row_results.append({
            "pitchMidi": key[0], "internalRateHz": key[1], "id72": key[2],
            "B": float(row["B"]), "geometryScale": float(prepared.scale),
            "geometrySha256": prepared.geometry_sha256,
            "activeStringCount": int(params["count"]),
            "Y0": y0, "syntheticBranch": {"omegaRadPerSecond": omega,
                                             "frequencyHz": omega / TAU,
                                             "zeta": zeta, "stiffness": stiffness,
                                             "peakMobilityRatioToY0": stiffness / (2.0 * zeta * omega * y0)},
            "branchEnergyCheck": energy_check,
            "zeroStiffnessIdentity": {"stationaryBoardMaxMatrixDelta": k0_stationary_delta,
                                      "movingBoardMatrixAssemblyConsistencyDelta": k0_moving_delta,
                                      "baselineR13RootSetRetained": True},
            "branchOpenLoopPoles": branch_poles,
            "movingBoardWorkAtOneKilohertz": {
                "boardMobilityReal": board_mobility.real,
                "boardMobilityImag": board_mobility.imag,
                "meanWorkPerForceSquared": 0.5 * board_mobility.real,
                "interpretation": "work term of the all-mode approximation; it does not establish production recurrence parity or full-model passivity",
            },
            "boardModel": {"sourceParameterized": True,
                           "productionParityStatus": board.production_parity_status,
                           "activeSympatheticGroupGatingModeled": False,
                           "velocityLinearization": SAMPLE_VELOCITY,
                           "masterGain": board.master_gain,
                           "heldEnvelope": 1.0, "sympatheticHeldKeysUndamped": [key[0]],
                           "soundboardModes": len(board.board_modes),
                           "sympatheticModes": len(board.symp_modes),
                           "schedule": "board feedback and sympathetic return use the modeled one-internal-sample carry; the sympathetic approximation continuously includes all 176 modes and omits plugin.c active-lane/state-energy group skipping"},
            "configurations": {
                "baselineStationary": baseline_stationary,
                "candidateStationary": candidate_stationary,
                "baselineMovingBoard": baseline_moving,
                "candidateMovingBoard": candidate_moving,
            },
            "candidateDeltas": {"stationaryBoard": stationary_delta,
                                "movingBoard": {
                                    "evaluationStatus": "NOT_EVALUATED_FOR_PRODUCTION_PARITY",
                                    "retainedApproximationDeltas": moving_delta}},
        })
        if index % 5 == 0:
            print(f"Dynamic matrix rows assembled: {index}/30", file=sys.stderr, flush=True)

    all_pole_observations = [
        pole
        for row in row_results
        for config in row["configurations"].values()
        for family in config["families"]
        for pole in family["complexPoles"]
    ]
    terminal_classification = classify_stability_terminal(all_pole_observations)
    stationary_configs = [
        row["configurations"][name]
        for row in row_results
        for name in ("baselineStationary", "candidateStationary")
    ]
    return {
        "schema": "issue7-dynamic-bridge-mobility-discriminator-v1",
        "status": terminal_classification,
        "approvalMarker": "ISSUE7_DYNAMIC_BRIDGE_MOBILITY_DISCRIMINATOR_V1_APPROVED",
        "scope": "zero-render small-signal held-note offline discriminator; stationary-board lane roots are evaluated; 60 moving-board configurations are retained as exploratory approximations and are NOT EVALUATED for production recurrence parity",
        "interpretation": "The relative-admittance branch is one synthetic feasibility discriminator. No calibrated piano relative admittance, production change, render, acoustic call, Stage3/4, or acceptance claim is made.",
        "environment": {"python": sys.version.split()[0], "platform": platform.platform()},
        "source": {
            "head": subprocess.run(["git", "rev-parse", "HEAD"], cwd=REPO,
                                   check=True, capture_output=True, text=True).stdout.strip(),
            "workingTreeClean": not bool(subprocess.run(["git", "status", "--porcelain"], cwd=REPO,
                                                        check=True, capture_output=True, text=True).stdout.strip()),
            "analyzerSha256": sha256_file(Path(__file__)),
            "checkerSha256": sha256_file(CHECKER_PATH),
            "pluginSha256": sha256_file(REPO / "wasm/plugins/dsp/super-synth/src/plugin.c"),
            "presetSnapshotSha256": sha256_file(preset_path),
            "normativeSpecSha256": sha256_file(REPO / "docs/specs/plugins/dsp/super-synth/physical-bridge-termination-v1-amendment.md"),
            "designSha256": sha256_file(REPO / "docs/design/plugins/dsp/super-synth/physical-bridge-termination-v1-design.md"),
        },
        "inputs": input_manifest,
        "numerics": {
            "sampleSchedule": "actual internal sample rate; the bridge loop uses discrete-time q=z^-1; the synthetic branch uses implicit-midpoint/bilinear discretization; soundboard and sympathetic recurrences use the source TPT state equations; carried feedback is delayed exactly one internal sample",
            "branchTransfer": "Yb(s)=k*s/(s^2+2*zeta*omega*s+omega^2), with s=2*Fs*(z-1)/(z+1)",
            "powerIdentity": "u*F=Y0*F^2+2*zeta*omega*w^2/k+dE/dt, evaluated at implicit-midpoint state/input",
            "branchPowerTolerance": ENERGY_TOLERANCE,
            "rootGridToleranceHz": ROOT_GRID_TOLERANCE_HZ,
            "characteristicResidualTolerance": CHARACTERISTIC_TOLERANCE,
            "matrixAssemblyConsistencyRelativeDeltaTolerance": MATRIX_TOLERANCE,
            "matrixAssemblyStatus": MATRIX_ASSEMBLY_STATUS,
            "matrixCrossCheckLimit": "The alternate lane assembly shares board.mobility(), synthetic branch mobility and the bridge junction lambda; it is algebraic consistency only, not independent board validation.",
            "outputRadiation": "excluded from bridge mobility; soundboard feedback and sympathetic returns remain in the state loop",
            "nonlinearAndRelease": "hammer collision, release damping, clamps away from the zero-signal linearization, and amplitude-envelope transitions are excluded",
        },
        "coverage": {
            "expectedRows": 30, "recomputedRows": len(row_results),
            "configurationCount": 4 * len(row_results),
            "movingBoardConfigurations": 2 * len(row_results),
            "movingBoardProductionParityStatus": "NOT_EVALUATED",
            "harmonics": list(HARMONICS), "activeLanesChecked": True,
            "allRootCrossingsUnique": True, "allRootGridsConverged": True,
            "stationaryModeledH1H8PoleRadiiBelowOne": all(
                config["allComputedH1H8PoleRadiiBelowOne"] for config in stationary_configs),
            "crossModelModalIdentity": "NOT_ESTABLISHED",
            "completeAllPoleCoverage": False,
            "stabilityVerdict": terminal_classification,
            "coverageLimit": "Stationary results cover only modeled H1-H8 lane roots; moving-board results are not production-parity evaluations. This does not enumerate every delay-line, soundboard and sympathetic coupled pole through Nyquist.",
        },
        "rows": row_results,
        "terminal": {
            "classification": terminal_classification,
            "reason": "A terminal REJECTED requires a uniquely identified unstable pole with independent verification and recurrence parity. Those properties are not established by this report; incomplete coverage remains INCONCLUSIVE.",
            "nextAction": "Obtain an independently measured, normalization-compatible relative bridge admittance with the existing board contribution excluded, under a separate owner decision.",
            "productionChanges": 0, "renders": 0, "acousticCalls": 0,
            "stage3OrStage4": "NOT RUN", "C08": "42/42 historical; zero eligible; no selection; prefix NOT_VERIFIED; unchanged",
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--package-dir", type=Path, required=True)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--dependency-dir", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    package, archive, dependency = (args.package_dir.resolve(), args.archive.resolve(),
                                    args.dependency_dir.resolve())
    output = output_path_allowed(args.out, [package, dependency, REPO])
    report = analyze(package, archive, dependency)
    output.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(json.dumps({"status": report["status"], "rows": report["coverage"]["recomputedRows"],
                      "configurations": report["coverage"]["configurationCount"],
                      "out": str(output)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ArithmeticError, KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        raise SystemExit(1)
