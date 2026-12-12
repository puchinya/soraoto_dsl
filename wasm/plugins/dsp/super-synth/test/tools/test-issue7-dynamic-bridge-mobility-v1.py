#!/usr/bin/env python3
"""Focused checker regressions for the approved Issue #7 diagnostic."""
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path


HERE = Path(__file__).resolve().parent
CHECKER_PATH = HERE / "verify-issue7-r13-ap6-reconstruction.py"
SPEC = importlib.util.spec_from_file_location("issue7_r13_reconstruction_checker", CHECKER_PATH)
CHECKER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECKER)
ANALYZER_PATH = HERE / "analyze-issue7-dynamic-bridge-mobility-v1.py"
ANALYZER_SPEC = importlib.util.spec_from_file_location("issue7_dynamic_bridge_mobility", ANALYZER_PATH)
ANALYZER = importlib.util.module_from_spec(ANALYZER_SPEC)
ANALYZER_SPEC.loader.exec_module(ANALYZER)


def ap4_rows():
    return [
        {"pitchMidi": pitch, "internalRateHz": rate, "id72": id72}
        for pitch, rate, id72 in sorted(CHECKER.expected_ap4_default_keys())
    ]


def comparison_rows():
    expected = sorted(CHECKER.expected_ap4_default_keys())
    keys = set(expected[:CHECKER.AP6_SELECTED_ROW_COUNT])
    return [
        {"pitchMidi": pitch, "internalRateHz": rate, "id72": id72}
        for pitch, rate, id72 in sorted(keys)
    ], keys


def quantized_result(root_hz=100.0, minimax=1.0):
    return {
        "orderedRoots": {
            "expectedRootCount": 1,
            "families": [{
                "n": 1,
                "targetHz": 100.0,
                "rootHzs": [root_hz],
                "branches": [{"crossingCount": 1, "phaseResidualRad": 0.0}],
            }],
        },
        "exactScore": {
            "minimaxScoreCents": minimax,
            "families": [{
                "n": 1,
                "centerErrorCents": minimax,
                "maxAbsLaneDeviationCents": minimax,
                "normalizedCurvatureErrorCents": 0.0,
                "actualFamilySpreadCents": 0.0,
                "spreadDeviationCents": 0.0,
            }],
        },
        "independentVerification": {
            "pass": True,
            "independentGridConverged": True,
            "allOracleExpectedRootsPresent": True,
            "allIndependentExpectedRootsPresent": True,
            "allIndependentPhaseCrossingsUniqueAndResidualChecked": True,
            "independentRootCounts": [1],
            "independentCrossingCounts": [[1]],
            "independentRootDeltaHz": 0.0,
            "maxMatrixRelativeDelta": 0.0,
            "maxCharacteristicPolynomialResidual": 0.0,
            "maxIndependentPhaseResidualRad": 0.0,
        },
    }


class AP4CartesianKeyTests(unittest.TestCase):
    def test_exact_30_key_cartesian_set_passes(self):
        rows = ap4_rows()
        self.assertEqual(len(rows), 30)
        self.assertEqual(
            set(CHECKER.validate_ap4_default_rows(rows)),
            CHECKER.expected_ap4_default_keys(),
        )

    def test_missing_ap4_key_fails(self):
        with self.assertRaisesRegex(ValueError, "Cartesian keys mismatch"):
            CHECKER.validate_ap4_default_rows(ap4_rows()[:-1])

    def test_duplicate_ap4_key_fails_even_at_expected_row_count(self):
        rows = ap4_rows()
        rows[-1] = dict(rows[0])
        with self.assertRaisesRegex(ValueError, "duplicate configuration key"):
            CHECKER.validate_ap4_default_rows(rows)


class ComparisonCsvKeyTests(unittest.TestCase):
    def test_exact_csv_keys_pass(self):
        rows, expected = comparison_rows()
        self.assertEqual(len(rows), 20)
        self.assertEqual(CHECKER.validate_comparison_csv_rows(rows, expected).keys(),
                         {(
                             int(row["pitchMidi"]),
                             int(row["internalRateHz"]),
                             float(row["id72"]),
                         ) for row in rows})

    def test_missing_csv_row_fails(self):
        rows, expected = comparison_rows()
        with self.assertRaisesRegex(ValueError, "must contain 20 rows"):
            CHECKER.validate_comparison_csv_rows(rows[:-1], expected)

    def test_duplicate_csv_row_fails_even_when_row_count_is_20(self):
        rows, expected = comparison_rows()
        rows[-1] = dict(rows[0])
        with self.assertRaisesRegex(ValueError, "duplicate key"):
            CHECKER.validate_comparison_csv_rows(rows, expected)

    def test_extra_duplicate_csv_row_fails_cardinality_check(self):
        rows, expected = comparison_rows()
        rows.append(dict(rows[0]))
        with self.assertRaisesRegex(ValueError, "must contain 20 rows"):
            CHECKER.validate_comparison_csv_rows(rows, expected)


class StaleArchiveRejectionTests(unittest.TestCase):
    def assert_rejected(self, saved, changed, expected_reason):
        reason = CHECKER.assert_stale_archive_rejected(
            saved, changed, "negative-test", [1], 1)
        self.assertIn(expected_reason, reason)

    def test_changed_recomputed_roots_are_rejected_by_normal_comparator(self):
        saved = quantized_result()
        changed = quantized_result(root_hz=100.25)
        self.assert_rejected(saved, changed, "archived/recomputed root delta")

    def test_changed_recomputed_score_is_rejected_by_normal_comparator(self):
        saved = quantized_result()
        changed = quantized_result(minimax=1.25)
        self.assert_rejected(saved, changed, "minimax score")

    def test_unchanged_recomputation_cannot_claim_stale_rejection(self):
        result = quantized_result()
        with self.assertRaisesRegex(ValueError, "stale archived roots and scores were accepted"):
            CHECKER.assert_stale_archive_rejected(
                result, result, "negative-test", [1], 1)


class JunctionAndPowerTests(unittest.TestCase):
    def test_unequal_impedance_one_two_and_three_string_power_identity(self):
        cases = [
            ([1.0], [0.25]),
            ([0.7, 1.3], [0.25, -0.1]),
            ([0.7, 1.1, 1.8], [0.25, -0.1, 0.06]),
        ]
        for impedances, incident in cases:
            with self.subTest(impedances=impedances):
                result = ANALYZER.solve_junction(impedances, incident, 0.037, 0.0035)
                scale = max(1e-12, abs(result["stringPower"]) + abs(result["bridgePower"]))
                self.assertLessEqual(abs(result["stringPower"] - result["bridgePower"]) / scale,
                                     1e-12)
                self.assertLessEqual(abs(result["bridgePower"] - result["powerSplit"]) / scale,
                                     1e-12)

    def test_nonpositive_or_nonfinite_junction_inputs_are_rejected(self):
        for args in [([0.0], [1.0], 0.0, 0.2), ([1.0], [1.0], 0.0, -0.2),
                     ([1.0], [float("nan")], 0.0, 0.2)]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                ANALYZER.solve_junction(*args)


class MidpointBranchTests(unittest.TestCase):
    def test_zero_stiffness_is_exactly_absent(self):
        self.assertEqual(ANALYZER.branch_admittance(1000.0, 384000, 0.01,
                                                    ANALYZER.TAU * 1000.0, 0.1, 0.0), 0j)
        self.assertEqual(ANALYZER.advance_branch(0.2, -0.3, 4.0, -2.0,
                                                 1 / 384000, ANALYZER.TAU * 1000.0,
                                                 0.1, 0.0), (0.2, -0.3))

    def test_midpoint_energy_identity_with_arbitrary_force_and_nonzero_state(self):
        result = ANALYZER.branch_step_balance(
            x=0.0003, w=-0.17, force0=0.42, force1=-0.26,
            dt=1 / 384000, y0=0.003, omega=ANALYZER.TAU * 1000.0,
            zeta=0.1, stiffness=0.2)
        self.assertLessEqual(result["energyResidual"], ANALYZER.ENERGY_TOLERANCE)

    def test_unforced_branch_loses_energy(self):
        omega, zeta, stiffness = ANALYZER.TAU * 1000.0, 0.1, 0.2
        old_energy = (1.0 + omega * omega * 1e-6) / (2.0 * stiffness)
        x1, w1 = ANALYZER.advance_branch(0.001, 1.0, 0.0, 0.0,
                                         1 / 384000, omega, zeta, stiffness)
        new_energy = (w1 * w1 + omega * omega * x1 * x1) / (2.0 * stiffness)
        self.assertLess(new_energy, old_energy)

    def test_isolated_midpoint_branch_poles_are_inside_unit_circle(self):
        poles = ANALYZER.branch_open_loop_poles(384000, ANALYZER.TAU * 1000.0, 0.1)
        self.assertEqual(len(poles), 2)
        self.assertTrue(all(pole["stable"] and pole["radius"] < 1.0 for pole in poles))

    def test_invalid_branch_parameters_are_rejected(self):
        for params in [(0.0, 0.1, 0.2), (10.0, -0.1, 0.2),
                       (10.0, 0.1, -0.2), (10.0, float("inf"), 0.2)]:
            with self.subTest(params=params), self.assertRaises(ValueError):
                ANALYZER.validate_branch(*params)


class BoardRecurrenceTests(unittest.TestCase):
    def test_one_held_key_activates_only_its_two_source_groups(self):
        held_midi = 60
        active_base = ((held_midi - 21) // 4) * 4
        groups = [
            (mode, base,
             int(base <= held_midi - 21 < base + 4), 0.0)
            for mode in range(2)
            for base in range(0, 88, 4)
        ]
        stepped = [
            (mode, base) for mode, base, active_lanes, state_energy in groups
            if ANALYZER.source_sympathetic_group_should_step(active_lanes, state_energy)
        ]
        self.assertEqual(stepped, [(0, active_base), (1, active_base)])
        self.assertEqual(len(groups), 44)

    def test_inactive_zero_energy_group_skips_even_with_nonzero_drive(self):
        groups = [(0, 0.0, (0.4, -0.2, 0.1))]
        stepped = [
            drive for active_lanes, state_energy, drive in groups
            if ANALYZER.source_sympathetic_group_should_step(active_lanes, state_energy)
        ]
        self.assertEqual(stepped, [])

    def test_inactive_group_with_carried_energy_is_still_stepped(self):
        self.assertTrue(ANALYZER.source_sympathetic_group_should_step(
            0, ANALYZER.SYMPATHETIC_GROUP_SKIP_ENERGY))

    def test_moving_board_is_marked_not_evaluated_for_source_parity(self):
        board = object.__new__(ANALYZER.ExistingGrandFeedback)
        self.assertEqual(
            board.production_parity_status,
            "NOT_EVALUATED_ACTIVE_SYMPATHETIC_GROUP_GATING_NOT_MODELED",
        )

    def test_cross_model_pole_pairing_is_not_claimed_from_branch_seed_indices(self):
        family = {
            "harmonic": 1,
            "rootHz": [100.0],
            "signedPitchResidualCents": [0.0],
            "complexPoles": [{"eigenBranchIndex": 0, "Q": 20.0}],
            "ambiguousComplexPolePairs": [],
        }
        deltas = ANALYZER.config_deltas(
            {"families": [family]},
            {"families": [dict(family, complexPoles=[{"eigenBranchIndex": 0, "Q": 30.0}])]},
        )
        self.assertEqual(deltas[0]["complexPolePairing"], "NOT_ESTABLISHED_MODAL_IDENTITY")
        self.assertEqual(deltas[0]["complexPoleComparisonStatus"], "NOT_EVALUATED")
        self.assertEqual(deltas[0]["complexPoleDeltas"], [])

    def test_verified_unstable_pole_rejects(self):
        pole = {
            "poleRadius": 1.001,
            "poleIdentityVerified": True,
            "numericallyResolvedWithinModel": True,
            "independentVerificationPassed": True,
            "recurrenceParityVerified": True,
        }
        self.assertEqual(ANALYZER.classify_stability_terminal([pole]), "REJECTED")

    def test_ambiguous_unstable_pole_remains_inconclusive(self):
        pole = {
            "poleRadius": 1.001,
            "poleIdentityVerified": False,
            "numericallyResolvedWithinModel": True,
            "independentVerificationPassed": True,
            "recurrenceParityVerified": True,
        }
        self.assertEqual(ANALYZER.classify_stability_terminal([pole]), "INCONCLUSIVE")

    def test_stable_poles_with_incomplete_coverage_remain_inconclusive(self):
        pole = {
            "poleRadius": 0.999,
            "poleIdentityVerified": True,
            "numericallyResolvedWithinModel": True,
            "independentVerificationPassed": True,
            "recurrenceParityVerified": True,
        }
        self.assertEqual(ANALYZER.classify_stability_terminal([pole]), "INCONCLUSIVE")

    def test_linear_resonator_state_transfer_is_finite_and_resonant(self):
        g, a1 = ANALYZER.resonator_coefficients(1000.0, 384000, 20.0)
        z = complex(__import__("cmath").exp(1j * ANALYZER.TAU * 1000.0 / 384000))
        response = ANALYZER.resonator_transfer(z, g, a1)
        self.assertTrue(__import__("math").isfinite(abs(response)))
        self.assertGreater(abs(response), 0.0)

    def test_three_zone_linear_solve_matches_identity(self):
        result = ANALYZER.solve_3x3(
            [[2 + 0j, 0j, 0j], [0j, 3 + 0j, 0j], [0j, 0j, 4 + 0j]],
            [2 + 0j, 6 + 0j, 12 + 0j])
        self.assertEqual(result, [1 + 0j, 2 + 0j, 3 + 0j])


class ReportPathTests(unittest.TestCase):
    def test_output_must_be_new_and_outside_protected_inputs(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            parent = root / "reports"
            protected = root / "canonical"
            parent.mkdir()
            protected.mkdir()
            fresh = parent / "decision.json"
            self.assertEqual(ANALYZER.output_path_allowed(fresh, [protected]), fresh.resolve())
            with self.assertRaisesRegex(ValueError, "canonical/frozen"):
                ANALYZER.output_path_allowed(protected / "decision.json", [protected])
            fresh.touch()
            with self.assertRaisesRegex(ValueError, "overwrite"):
                ANALYZER.output_path_allowed(fresh, [protected])


if __name__ == "__main__":
    unittest.main()
