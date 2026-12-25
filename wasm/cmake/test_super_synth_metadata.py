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
import super_synth_grand_piano  # noqa: E402


class DescriptorTests(unittest.TestCase):
    def test_descriptor_does_not_expose_plugin_state(self):
        _, model = metadata.parse_interface(WASM_ROOT / "plugins/dsp/super-synth/interface.soraoto")
        descriptor = metadata.descriptor(model, PRESETS)
        self.assertNotIn("state", descriptor)
        self.assertNotIn("supports_unit_data", descriptor["units"][0])
        self.assertNotIn("supports_program_data", descriptor["program_lists"][0])


class GrandPianoDataTests(unittest.TestCase):
    PATH = WASM_ROOT / "plugins/dsp/super-synth/grand-piano.json"

    def setUp(self):
        self.data = json.loads(self.PATH.read_text(encoding="utf-8"))

    def test_product_data_generates_the_tracked_header(self):
        header = super_synth_grand_piano.header(self.PATH)
        self.assertEqual(header, super_synth_grand_piano.header(self.PATH))
        self.assertEqual(header, (WASM_ROOT / "shared/generated/super-synth_grand_piano.h").read_text(encoding="utf-8"))

    def test_every_field_is_required_and_unknown_fields_are_rejected(self):
        for section, fields in super_synth_grand_piano.SCHEMA.items():
            for field in fields:
                broken = copy.deepcopy(self.data)
                del broken[section][field]
                with self.subTest(field=f"{section}.{field}"), self.assertRaises(ValueError):
                    super_synth_grand_piano.validate(broken)
        self.data["string"]["extra"] = 1
        with self.assertRaises(ValueError):
            super_synth_grand_piano.validate(self.data)

    def test_bad_values_are_rejected(self):
        cases = [("kind", "other"), ("hammer.mass_kg", [0, 1, 1, 1, 1, 1]), ("hammer.loss", [.1, .1, .1, .1, .1, float("nan")]), ("hammer.loss", [.1, .1, .1, .1, .1, True]),
                 ("string.length_m", [1]), ("string.length_key", [21, 21, 52, 60, 73, 91, 108]), ("board.q", [1] * 23)]
        for path, value in cases:
            broken = copy.deepcopy(self.data)
            *parents, name = path.split(".")
            target = broken[parents[0]] if parents else broken
            target[name] = value
            with self.subTest(path=path, value=value), self.assertRaises(ValueError):
                super_synth_grand_piano.validate(broken)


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
