import copy
import importlib.util
import json
import math
import pathlib
import unittest
import sys


WASM_ROOT = pathlib.Path(__file__).resolve().parents[1]
MODULE_SPEC = importlib.util.spec_from_file_location(
    "super_synth_metadata", pathlib.Path(__file__).with_name("super_synth_metadata.py")
)
metadata = importlib.util.module_from_spec(MODULE_SPEC)
MODULE_SPEC.loader.exec_module(metadata)
PLUGIN_MODULE_SPEC = importlib.util.spec_from_file_location(
    "generate_plugin_metadata", pathlib.Path(__file__).with_name("generate_plugin_metadata.py")
)
plugin_metadata = importlib.util.module_from_spec(PLUGIN_MODULE_SPEC)
PLUGIN_MODULE_SPEC.loader.exec_module(plugin_metadata)
PRESETS = json.loads((WASM_ROOT / "plugins/dsp/super-synth/presets.json").read_text(encoding="utf-8"))

sys.path.insert(0, str(WASM_ROOT / "cmake"))
import super_synth_revision6  # noqa: E402


class GrandProfileSchemaTests(unittest.TestCase):
    def test_complete_factory_profile_is_valid(self):
        self.assertEqual(len(metadata.validate_grand_profiles(PRESETS)), 1)
        self.assertEqual(metadata.GRAND_PROFILE_REVISION, 5)
        self.assertEqual(PRESETS["concert_grand"]["engine_config"]["revision"], 5)

    def test_time_normalized_string_loss_schema_is_revision_three(self):
        config = PRESETS["concert_grand"]["engine_config"]["string"]
        self.assertEqual(config["decay_reference_midi"], 60.0)
        self.assertEqual(config["reference_loss_base"], 0.0019965984251968504)
        self.assertNotIn("reference_loss_velocity_base", config)
        self.assertNotIn("reference_loss_velocity_scale", config)

    def test_revision_mismatch_is_rejected(self):
        for revision in (2, 3, 4, 6):
            presets = copy.deepcopy(PRESETS)
            presets["concert_grand"]["engine_config"]["revision"] = revision
            with self.subTest(revision=revision), self.assertRaisesRegex(ValueError, "engine_config.revision must be 5"):
                metadata.validate_grand_profiles(presets)

    def test_treble_hardness_scale_accepts_approved_bounds(self):
        for value in (0.5, 1.0, 2.0):
            presets = copy.deepcopy(PRESETS)
            presets["concert_grand"]["engine_config"]["hammer"]["velocity_hardness_scale_treble"] = value
            with self.subTest(value=value):
                metadata.validate_grand_profiles(presets)

    def test_treble_hardness_scale_rejects_outside_and_non_finite_values(self):
        for value in (0.499999, 2.000001, math.nan, math.inf):
            presets = copy.deepcopy(PRESETS)
            presets["concert_grand"]["engine_config"]["hammer"]["velocity_hardness_scale_treble"] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "velocity_hardness_scale_treble"):
                metadata.validate_grand_profiles(presets)

    def test_treble_hardness_scale_is_required(self):
        presets = copy.deepcopy(PRESETS)
        del presets["concert_grand"]["engine_config"]["hammer"]["velocity_hardness_scale_treble"]
        with self.assertRaisesRegex(ValueError, "missing fields: velocity_hardness_scale_treble"):
            metadata.validate_grand_profiles(presets)

    def test_stage3e_response_fields_accept_approved_bounds(self):
        for low, mid, bass in ((0.35, 0.35, 0.0), (1.0, 1.0, 2.0)):
            presets = copy.deepcopy(PRESETS)
            hammer = presets["concert_grand"]["engine_config"]["hammer"]
            hammer["velocity_launch_scale_low"] = low
            hammer["velocity_launch_scale_mid"] = mid
            hammer["velocity_hardness_scale_bass"] = bass
            metadata.validate_grand_profiles(presets)

    def test_stage3e_response_fields_reject_outside_bounds(self):
        cases = (("velocity_launch_scale_low", 0.349999), ("velocity_launch_scale_low", 1.000001),
                 ("velocity_launch_scale_mid", 0.349999), ("velocity_launch_scale_mid", 1.000001),
                 ("velocity_hardness_scale_bass", -0.000001), ("velocity_hardness_scale_bass", 2.000001))
        for key, value in cases:
            presets = copy.deepcopy(PRESETS)
            presets["concert_grand"]["engine_config"]["hammer"][key] = value
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, key):
                metadata.validate_grand_profiles(presets)

    def test_stage3e_response_fields_are_required(self):
        for key in ("velocity_launch_scale_low", "velocity_launch_scale_mid", "velocity_hardness_scale_bass"):
            presets = copy.deepcopy(PRESETS)
            del presets["concert_grand"]["engine_config"]["hammer"][key]
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, f"missing fields: {key}"):
                metadata.validate_grand_profiles(presets)

    def test_velocity_hardness_amount_accepts_approved_domain(self):
        for value in (0.0, 1.0):
            presets = copy.deepcopy(PRESETS)
            presets["concert_grand"]["engine_config"]["hammer"]["velocity_hardness_amount"] = value
            metadata.validate_grand_profiles(presets)

    def test_velocity_hardness_amount_rejects_outside_domain(self):
        for value in (-1e-9, 1.0 + 1e-9, math.nan, math.inf):
            presets = copy.deepcopy(PRESETS)
            presets["concert_grand"]["engine_config"]["hammer"]["velocity_hardness_amount"] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "velocity_hardness_amount"):
                metadata.validate_grand_profiles(presets)

    def test_velocity_hardness_amount_is_required(self):
        presets = copy.deepcopy(PRESETS)
        del presets["concert_grand"]["engine_config"]["hammer"]["velocity_hardness_amount"]
        with self.assertRaisesRegex(ValueError, "missing fields: velocity_hardness_amount"):
            metadata.validate_grand_profiles(presets)

    def test_missing_field_is_rejected(self):
        presets = copy.deepcopy(PRESETS)
        del presets["concert_grand"]["engine_config"]["hammer"]["force_scale"]
        with self.assertRaisesRegex(ValueError, "missing fields: force_scale"):
            metadata.validate_grand_profiles(presets)

    def test_unknown_field_is_rejected(self):
        presets = copy.deepcopy(PRESETS)
        presets["concert_grand"]["engine_config"]["soundboard"]["unknown_tuning"] = 1.0
        with self.assertRaisesRegex(ValueError, "unknown fields: unknown_tuning"):
            metadata.validate_grand_profiles(presets)

    def test_dry_longitudinal_gain_is_fixed_at_zero(self):
        presets = copy.deepcopy(PRESETS)
        presets["concert_grand"]["engine_config"]["radiation"]["dry_longitudinal_gain"] = 0.0
        metadata.validate_grand_profiles(presets)
        presets["concert_grand"]["engine_config"]["radiation"]["dry_longitudinal_gain"] = 0.0001
        with self.assertRaisesRegex(ValueError, "dry_longitudinal_gain is FIXED_ARCHITECTURE and must be 0.0"):
            metadata.validate_grand_profiles(presets)

    def test_wrong_array_length_is_rejected(self):
        presets = copy.deepcopy(PRESETS)
        presets["concert_grand"]["engine_config"]["soundboard"]["modes"].pop()
        with self.assertRaisesRegex(ValueError, "exactly 24 entries"):
            metadata.validate_grand_profiles(presets)

    def test_non_finite_numeric_field_is_rejected(self):
        presets = copy.deepcopy(PRESETS)
        presets["concert_grand"]["engine_config"]["hammer"]["force_scale"] = math.inf
        with self.assertRaisesRegex(ValueError, "finite number"):
            metadata.validate_grand_profiles(presets)

    def test_invalid_order_and_passivity_are_rejected(self):
        presets = copy.deepcopy(PRESETS)
        presets["concert_grand"]["engine_config"]["string"]["one_to_two_string_midi"] = 50
        with self.assertRaisesRegex(ValueError, "string-count transitions"):
            metadata.validate_grand_profiles(presets)
        presets = copy.deepcopy(PRESETS)
        presets["concert_grand"]["engine_config"]["string"]["bridge_termination"]["passive_max"] = 0.8
        with self.assertRaisesRegex(ValueError, "passive range"):
            metadata.validate_grand_profiles(presets)

    def test_missing_grand_profile_is_rejected(self):
        presets = copy.deepcopy(PRESETS)
        del presets["concert_grand"]["engine_config"]
        with self.assertRaisesRegex(ValueError, "requires engine_config"):
            metadata.validate_grand_profiles(presets)

    def test_second_profile_generates_without_source_changes_and_is_deterministic(self):
        presets = copy.deepcopy(PRESETS)
        variant = copy.deepcopy(presets["concert_grand"])
        variant["engine_config"]["hammer"]["force_scale"] = 123.0
        presets["test_grand_variant"] = variant
        first = metadata.grand_profile_header(presets)
        second = metadata.grand_profile_header(presets)
        self.assertEqual(first.encode("utf-8"), second.encode("utf-8"))
        self.assertIn("#define SORAOTO_GRAND_PROFILE_COUNT 2", first)
        self.assertIn(".force_scale = 123.0f", first)
        self.assertIn(".velocity_launch_scale_low = 0.34999999999999998f", first)
        self.assertIn(".velocity_launch_scale_mid = 0.55000000000000004f", first)
        self.assertIn(".velocity_hardness_scale_bass = 0.5f", first)
        self.assertIn(".velocity_hardness_scale_treble = 1.0f", first)

    def test_descriptor_does_not_expose_internal_config_or_plugin_state(self):
        _, model = metadata.parse_interface(WASM_ROOT / "plugins/dsp/super-synth/interface.soraoto")
        descriptor = metadata.descriptor(model, PRESETS)
        extension_presets = descriptor["x-net.daradara.soraotodsl-browser"]["presets"]
        self.assertNotIn("engine_config", extension_presets["concert_grand"])
        self.assertNotIn("state", descriptor)
        self.assertNotIn("supports_unit_data", descriptor["units"][0])
        self.assertNotIn("supports_program_data", descriptor["program_lists"][0])


class GrandRevision6Tests(unittest.TestCase):
    PATH = WASM_ROOT / "plugins/dsp/super-synth/grand-revision6.json"

    def setUp(self):
        self.data = json.loads(self.PATH.read_text(encoding="utf-8"))

    def test_product_data_generates_the_tracked_header(self):
        header = super_synth_revision6.header(self.PATH)
        self.assertEqual(header, super_synth_revision6.header(self.PATH))
        self.assertEqual(header, (WASM_ROOT / "shared/generated/super-synth_grand_revision6.h").read_text(encoding="utf-8"))

    def test_every_field_is_required_and_unknown_fields_are_rejected(self):
        for section, fields in super_synth_revision6.SCHEMA.items():
            for field in fields:
                broken = copy.deepcopy(self.data)
                del broken[section][field]
                with self.subTest(field=f"{section}.{field}"), self.assertRaises(ValueError):
                    super_synth_revision6.validate(broken)
        self.data["string"]["extra"] = 1
        with self.assertRaises(ValueError):
            super_synth_revision6.validate(self.data)

    def test_bad_values_are_rejected(self):
        cases = [("revision", 5), ("hammer.mass_kg", [0, 1, 1, 1, 1, 1]), ("hammer.loss", [.1, .1, .1, .1, .1, float("nan")]), ("hammer.loss", [.1, .1, .1, .1, .1, True]),
                 ("string.length_m", [1]), ("string.length_key", [21, 21, 52, 60, 73, 91, 108]), ("board.q", [1] * 23)]
        for path, value in cases:
            broken = copy.deepcopy(self.data)
            *parents, name = path.split(".")
            target = broken[parents[0]] if parents else broken
            target[name] = value
            with self.subTest(path=path, value=value), self.assertRaises(ValueError):
                super_synth_revision6.validate(broken)


class MetadataGeneratorCompatibilityTests(unittest.TestCase):
    def test_cmake_and_super_synth_default_normalization_match(self):
        _, model = metadata.parse_interface(WASM_ROOT / "plugins/dsp/super-synth/interface.soraoto")
        parameters = model["parameters"]
        logarithmic = [parameter for parameter in parameters if parameter.get("scale", {}).get("kind") == "log"]
        self.assertGreater(len(logarithmic), 0)
        for parameter in parameters:
            with self.subTest(path=parameter["path"]):
                self.assertAlmostEqual(
                    metadata.normalized_default(parameter),
                    plugin_metadata.normalized_default(parameter),
                    places=12,
                )

    def test_log_default_rejects_non_positive_values(self):
        _, model = metadata.parse_interface(WASM_ROOT / "plugins/dsp/super-synth/interface.soraoto")
        parameter = next(p for p in model["parameters"] if p.get("scale", {}).get("kind") == "log")
        for value in (0, -1):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "invalid logarithmic parameter value"):
                plugin_metadata.normalized_value(parameter, value)


if __name__ == "__main__":
    unittest.main()
