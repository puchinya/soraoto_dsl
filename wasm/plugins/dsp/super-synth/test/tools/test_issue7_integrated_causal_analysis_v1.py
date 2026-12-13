import math
import json
import unittest
from pathlib import Path

from issue7_integrated_causal_analysis_v1 import (
    adjacent_f32,
    allpass_response,
    candidate_midi_hz,
    difference_filter_response,
    midi_frequency_error_cents,
    require_complete_ids,
    require_same_rate,
    setup_segment,
    _grand_lane_pitch,
    _grand_lane_strike_position,
    _preset_engine_config,
)


class IntegratedCausalAnalysisTests(unittest.TestCase):
    def test_candidate_pitch_conversion_is_continuous_and_accurate(self):
        pitches = [20.0, 21.0, 32.999996185302734, 33.0,
                   44.999996185302734, 45.0, 68.999996185302734, 69.0,
                   104.99999237060547, 105.0, 109.0]
        for pitch in pitches:
            actual = candidate_midi_hz(pitch)
            expected = 440.0 * 2.0 ** ((pitch - 69.0) / 12.0)
            self.assertLessEqual(abs(midi_frequency_error_cents(actual, expected)), 0.01)

    def test_candidate_pitch_conversion_at_every_octave_boundary_neighbor(self):
        for boundary in range(21, 106, 12):
            for pitch in (adjacent_f32(boundary, False), float(boundary),
                          adjacent_f32(boundary, True)):
                actual = candidate_midi_hz(pitch)
                expected = 440.0 * 2.0 ** ((pitch - 69.0) / 12.0)
                self.assertLessEqual(abs(midi_frequency_error_cents(actual, expected)), 0.01)

    def test_candidate_error_bound_for_all_concert_grand_key_lanes(self):
        repo = Path(__file__).resolve().parents[6]
        presets = json.loads((repo / "wasm/plugins/dsp/super-synth/presets.json").read_text())
        config = _preset_engine_config(presets)
        lanes_checked = 0
        maximum_error = 0.0
        for midi in range(21, 109):
            string = config["string"]
            count = (1 if midi < string["one_to_two_string_midi"] else
                     2 if midi < string["two_to_three_string_midi"] else 3)
            for lane in range(count):
                lane_pitch, _ = _grand_lane_pitch(midi, lane, config)
                actual = candidate_midi_hz(lane_pitch)
                expected = 440.0 * 2.0 ** ((lane_pitch - 69.0) / 12.0)
                maximum_error = max(maximum_error,
                                    abs(midi_frequency_error_cents(actual, expected)))
                lanes_checked += 1
        self.assertEqual(lanes_checked, 222)
        self.assertLessEqual(maximum_error, 0.01)

    def test_allpass_response_has_unity_magnitude_and_known_dc_phase(self):
        self.assertAlmostEqual(allpass_response(0.3, 0.0, 96000.0).real, 1.0, places=12)
        for frequency in (100.0, 4000.0, 20000.0, 47000.0):
            self.assertAlmostEqual(abs(allpass_response(0.3, frequency, 96000.0)), 1.0, places=12)

    def test_difference_filter_has_known_quadrature_gain_and_phase(self):
        response = difference_filter_response(1.0, 24000.0, 96000.0)
        self.assertAlmostEqual(response.real, 2.0, places=12)
        self.assertAlmostEqual(response.imag, 1.0, places=12)
        self.assertAlmostEqual(abs(response), math.sqrt(5.0), places=12)
        self.assertAlmostEqual(math.degrees(math.atan2(response.imag, response.real)),
                               math.degrees(math.atan(0.5)), places=12)
        self.assertEqual(difference_filter_response(0.0, 4000.0, 96000.0), 1.0 + 0.0j)

    def test_missing_or_duplicate_evidence_fails_closed(self):
        expected = ["case-a", "case-b", "case-c"]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            require_complete_ids(["case-a", "case-c"], expected)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            require_complete_ids(["case-a", "case-a", "case-c"], expected)
        require_complete_ids(expected, expected)

    def test_cross_rate_spectral_comparison_fails_closed(self):
        self.assertEqual(require_same_rate(96000, 96000), 96000)
        with self.assertRaisesRegex(ValueError, "sample-rate mismatch"):
            require_same_rate(96000, 48000)

    def test_segment_setup_clamps_and_uses_ceil(self):
        self.assertEqual(setup_segment(3.25), (4, 0.75))
        self.assertEqual(setup_segment(3.0), (3, 0.0))
        self.assertEqual(setup_segment(0.5), (2, 0.95))
        self.assertEqual(setup_segment(10000.0), (4094, 0.0))

    def test_grand_lane_strike_offsets_are_included_and_clamped(self):
        repo = Path(__file__).resolve().parents[6]
        presets = json.loads((repo / "wasm/plugins/dsp/super-synth/presets.json").read_text())
        config = _preset_engine_config(presets)
        positions = [_grand_lane_strike_position(81, lane, config) for lane in range(3)]
        self.assertEqual(len(set(positions)), 3)
        self.assertTrue(all(0.07 <= position <= 0.175 for position in positions))


if __name__ == "__main__":
    unittest.main()
