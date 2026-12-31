#!/usr/bin/env python3
"""Proves that soraoto_abi_check.py accepts conforming plugins and detects each violation.

Usage: test_soraoto_abi_check.py <directory with tone.wasm, echo.wasm and faults.wasm>
"""
import importlib.util
import io
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import soraoto_abi_check as abi

SCRIPT = Path(abi.__file__)
MODULES = Path(os.environ.get("SORAOTO_ABI_MODULES", SCRIPT.parents[2] / "build" / "engine"))
HAS_WASMTIME = importlib.util.find_spec("wasmtime") is not None


def leb(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    return bytes(out + bytes([n]))


def named(name, body):
    return leb(len(name)) + name.encode() + body


class Sections:
    """A module as an editable list of [section id, body]."""

    def __init__(self, data):
        r = abi.Bytes(data, 8)
        self.items = []
        while not r.done():
            kind = r.byte()
            self.items.append([kind, r.take(r.u())])

    def get(self, kind):
        return next(s for s in self.items if s[0] == kind)

    def custom(self, name):
        prefix = named(name, b"")
        return next(s for s in self.items if s[0] == 0 and s[1].startswith(prefix))

    def append(self, kind, entry):
        """Adds one entry to a section that is a vector, creating the section in its place if needed."""
        section = next((s for s in self.items if s[0] == kind), None)
        if section is None:
            section = [kind, b"\0"]
            order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 10, 11]
            at = next(i for i, s in enumerate(self.items) if s[0] and order.index(s[0]) > order.index(kind))
            self.items.insert(at, section)
        r = abi.Bytes(section[1])
        count = r.u()
        section[1] = leb(count + 1) + section[1][r.pos :] + entry

    def function(self, body):
        """Adds a function of type 0 with the given instructions."""
        self.append(3, b"\0")
        code = b"\0" + body + b"\x0b"
        self.append(10, leb(len(code)) + code)

    def bytes(self):
        return b"\0asm\1\0\0\0" + b"".join(bytes([k]) + leb(len(b)) + b for k, b in self.items)


def failures(data, **options):
    report, _ = abi.check(data, **options)
    return {f["rule"]: " | ".join(f["problems"]) for f in report.failures}


INTERFACE = """plugin interface Tone {
  abi: "1.0"
  id: "soraoto.example.tone"
  name: "Example Tone"
  version: "0.1.0"
  kind: instrument
  enum Wave { sine soft_square }
  // comment
  parameter level: Norm { id: 1 default: 0.25 range: 0.0..1.0 automation: sample_accurate modulation: none }
  parameter release: Time { id: 2 default: 200ms range: 5ms..5s scale: logarithmic automation: sample_accurate }
  parameter wave: Enum<Wave> { id: 3 default: sine automation: sample_accurate }
}
"""


class Static(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tone = (MODULES / "tone.wasm").read_bytes()
        cls.descriptor = abi.cbor_decode(next(b for n, b in abi.Module(cls.tone).customs if n == "soraoto.plugin.v1"))

    def edited(self, edit):
        s = Sections(self.tone)
        edit(s)
        return s.bytes()

    def expect(self, rule, text, data):
        found = failures(data, static_only=True)
        self.assertIn(rule, found)
        self.assertIn(text, found[rule])

    def test_rebuilding_changes_nothing(self):
        self.assertEqual(self.edited(lambda s: None), self.tone)
        self.assertEqual(failures(self.tone, static_only=True), {})

    def test_module_format(self):
        self.expect("module", "not a core", b"\0asm\x0d\0\1\0")
        self.expect("module", "unexpected end", self.tone[:-5])

    def test_position_independence(self):
        def replaced(entries):
            def edit(s):
                s.custom("dylink.0")[1] = named("dylink.0", entries)
            return edit

        self.expect("position-independent", "exactly one", self.edited(lambda s: s.items.remove(s.custom("dylink.0"))))
        self.expect("position-independent", "exactly one", self.edited(lambda s: s.items.append(list(s.custom("dylink.0")))))
        library = b"\1" + named("libx", b"")
        self.expect("position-independent", "libx", self.edited(replaced(b"\2" + leb(len(library)) + library)))

    def test_imports(self):
        at = abi.Module(self.tone).shared_flag_at
        self.expect("imports", "shared memory32", self.tone[:at] + b"\1" + self.tone[at + 1 :])
        host = lambda name, type_index: named("soraoto_host_v1", named(name, b"\0" + leb(type_index)))
        self.expect("imports", "GOT.mem.x is not allowed", self.edited(lambda s: s.append(2, named("GOT.mem", named("x", b"\3\x7f\1")))))
        self.expect("imports", "env.puts is not allowed", self.edited(lambda s: s.append(2, named("env", named("puts", b"\0\0")))))
        self.expect("imports", "is not a Host function", self.edited(lambda s: s.append(2, host("open_file", 0))))
        self.expect("imports", "wrong signature", self.edited(lambda s: s.append(2, host("system_time_ns", 0))))
        self.expect("imports", "wrong type", self.tone.replace(b"\x0d__memory_base\3\x7f\0", b"\x0d__memory_base\3\x7e\0"))
        self.expect("imports", "env.memory is not imported", self.tone.replace(b"\3env\6memory", b"\3env\6memorx"))

    def test_exports(self):
        self.expect("exports", "soraoto_plugin_reset is missing", self.tone.replace(b"soraoto_plugin_reset", b"soraoto_plugin_resex"))
        exports = abi.Module(self.tone).exports
        entry = lambda name: named(f"soraoto_plugin_{name}", b"\0" + leb(exports[f"soraoto_plugin_{name}"][1]))
        wrong = named("soraoto_plugin_reset", b"\0" + leb(exports["soraoto_plugin_process"][1]))
        self.expect("exports", "has signature", self.tone.replace(entry("reset"), wrong))
        self.expect("exports", "memory is exported", self.edited(lambda s: s.append(7, named("memory", b"\2\0"))))

    def test_static_state(self):
        size, align = abi.dylink(next(b for n, b in abi.Module(self.tone).customs if n == "dylink.0"))["mem"]
        info = leb(size + 64) + leb(align) + b"\0\0"

        def grow(s):
            s.custom("dylink.0")[1] = named("dylink.0", b"\1" + leb(len(info)) + info)

        self.expect("no-static-state", ".bss", self.edited(grow))
        self.expect("no-static-state", "defines a memory", self.edited(lambda s: s.append(5, b"\0\1")))
        self.expect("no-static-state", "mutable globals", self.edited(lambda s: [s.append(6, b"\x7f\1\x41\0\x0b") for _ in range(2)]))

    def test_instructions(self):
        zero = b"\xfd\x0c" + bytes(16)
        for text, body in (
            ("memory.grow", b"\x41\0\x40\0\x1a"),
            ("relaxed-simd", zero + zero + b"\xfd\x80\x02\x1a"),
            ("atomic.wait", b"\x41\0\x41\0\x42\0\xfe\x01\x02\0\x1a"),
        ):
            self.expect("instructions", text, self.edited(lambda s: s.function(body)))
        self.expect("module", "tail call", self.edited(lambda s: s.function(b"\x12\0")))
        self.expect("module", "GC", self.edited(lambda s: s.function(b"\xfb\0\0")))

        def scalar_only(s):
            count = abi.Bytes(s.get(10)[1]).u()
            s.get(10)[1] = leb(count) + b"\3\0\0\x0b" * count

        self.expect("instructions", "no simd128", self.edited(scalar_only))

    def described(self, change=None, raw=None):
        import copy

        d = copy.deepcopy(self.descriptor)
        if change:
            change(d)

        def edit(s):
            s.custom("soraoto.plugin.v1")[1] = named("soraoto.plugin.v1", abi.cbor_encode(d) if raw is None else raw)

        return self.edited(edit)

    def test_descriptor(self):
        self.assertEqual(failures(self.described(), static_only=True), {})
        self.expect("descriptor", "exactly one", self.edited(lambda s: s.items.remove(s.custom("soraoto.plugin.v1"))))
        self.expect("descriptor", "exactly one", self.edited(lambda s: s.items.append(list(s.custom("soraoto.plugin.v1")))))
        self.expect("descriptor", "short float", self.described(raw=b"\xa1\x61a\xf9\0\0"))
        self.expect("descriptor", "canonical", self.described(raw=b"\xa2\x61b\1\x61a\1"))

        def setter(*path):
            *parents, last, value = path

            def change(d):
                for key in parents:
                    d = d[key]
                d[last] = value

            return change

        for text, change in (
            ("abi_major", setter("abi_major", 2)),
            ("reverse-DNS", setter("id", "tone")),
            ("SemVer", setter("version", "1.0")),
            ("routing_hints", lambda d: d.pop("routing_hints")),
            ("kinds", setter("kinds", [])),
            ("shared-memory", setter("required_wasm_features", ["simd128"])),
            ("max_instances", setter("max_instances", 0)),
            ("repeated 1", setter("parameters", 1, "id", 1)),
            ("parameter path", setter("parameters", 1, "path", "level")),
            ("unknown unit", setter("parameters", 0, "unit_id", 9)),
            ("outside", setter("parameters", 0, "default", 2.0)),
            ("min < max", setter("parameters", 0, "max", 0.0)),
            ("positive range", setter("parameters", 1, "min", 0.0)),
            ("enum value", setter("parameters", 2, "default", "triangle")),
            ("discrete", setter("parameters", 2, "modulation", {"kind": "audio"})),
            ("missing hidden", lambda d: d["parameters"][0].pop("hidden")),
            ("bus id", setter("event_buses", 0, "id", 2)),
            ("supported_layouts", setter("audio_buses", 0, "supported_layouts", [])),
            ("factory_presets id", setter("factory_presets", 1, "id", 1)),
        ):
            with self.subTest(text):
                self.expect("descriptor", text, self.described(change))

    def test_services(self):
        command = {"id": "list", "parameters": [{"name": "models", "type": "files"}], "result": "choices", "timeout_ms": 1000}
        for text, fields in (
            ("name of an action", {"commands": [{**command, "id": "set"}]}),
            ("timeout_ms", {"commands": [{**command, "timeout_ms": 0}]}),
            ("result", {"commands": [{**command, "result": "files"}]}),
            ("a name and a type", {"commands": [{**command, "parameters": [{"name": "x", "type": "choices"}]}]}),
            ("name of its own", {"commands": [command, command]}),
            ("name of its own", {"file_slots": [{"id": "a b"}]}),
            ("https address", {"file_slots": [{"id": "a", "terms_url": "javascript:alert(1)"}]}),
            ("must be a Bool", {"file_slots": [{"id": "a", "writable": 1}]}),
            ("unknown parameter", {"canvases": [{"id": "wave", "parameters": [99]}]}),
            ("state_schema", {"state_targets": ["song"]}),
            ("unknown value", {"state_targets": ["disk"], "state_schema": {"song": [], "user": []}}),
        ):
            with self.subTest(text):
                self.expect("descriptor", text, self.described(lambda d: d.update(fields)))
        self.assertEqual(failures(self.described(lambda d: d.update(commands=[command], state_targets=[])), static_only=True), {})

    def test_renderer(self):
        def descriptor(change=lambda d: None):
            data = (MODULES / "singer.wasm").read_bytes()
            s, d = Sections(data), abi.cbor_decode(next(b for n, b in abi.Module(data).customs if n == "soraoto.plugin.v1"))
            change(d)
            s.custom("soraoto.plugin.v1")[1] = named("soraoto.plugin.v1", abi.cbor_encode(d))
            return s.bytes()

        def packed(module, *paths):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as z:
                for path, body in (("plugin.wasm", module), *((p, b"x") for p in paths)):
                    z.writestr(path, body)
            return out.getvalue()

        self.assertEqual(abi.check(packed(descriptor(), "renderer/main.js", "resources/a"), static_only=True)[1], "pass")
        self.assertEqual(abi.check(packed(descriptor(lambda d: d["renderer"].pop("timeline")), "renderer/main.js", "resources/a"), static_only=True)[1], "pass")
        tone = (MODULES / "tone.wasm").read_bytes()
        for rule, text, data in (
            ("package", "needs a package", descriptor()),
            ("package", "needs a package", packed(descriptor(), "renderer/other.js")),
            ("package", "does not name", packed(tone, "renderer/main.js")),
            ("package", "only plugin.wasm", packed(tone, "ui/main.soraotoui")),
            ("package", "not a path", packed(tone, "resources/../a")),
            ("package", "not a package", packed(tone)[:-30]),
            ("descriptor", "needs a renderer", descriptor(lambda d: d.pop("renderer"))),
            ("descriptor", "bus_id", descriptor(lambda d: d["renderer"].update(bus_id=2))),
            ("descriptor", "outputs must have a bus_id", descriptor(lambda d: d["renderer"].update(outputs=[4]))),
            ("descriptor", "each output with the role aux once", descriptor(lambda d: d["renderer"].update(outputs=[{"bus_id": 2, "rendered_id": 5}]))),
            ("descriptor", "name each input bus", descriptor(lambda d: d["renderer"].pop("outputs"))),
            ("descriptor", "path", descriptor(lambda d: next(b for b in d["audio_buses"] if b["id"] == 4).pop("path"))),
            ("descriptor", "neither required nor active", descriptor(lambda d: next(b for b in d["audio_buses"] if b["id"] == 4).update(default_active=True))),
            ("descriptor", "unknown parameter", descriptor(lambda d: d["renderer"].update(parameters=[99]))),
            ("descriptor", "control_hz", descriptor(lambda d: d["renderer"].update(control_hz=0))),
            ("descriptor", "timeout_ms", descriptor(lambda d: d["renderer"].update(timeout_ms=600_001))),
            ("descriptor", "timeline", descriptor(lambda d: d["renderer"].update(timeline="bar"))),
        ):
            with self.subTest(text):
                report, _ = abi.check(data, static_only=True)
                self.assertIn(text, str(next((f["problems"] for f in report.failures if f["rule"] == rule), report.failures)))

    def test_archive(self):
        def packed(files, **options):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w", **options) as z:
                for path, data in files:
                    z.writestr(path, data)
            return out.getvalue()

        def having(*archives, told=True):
            s = Sections(self.described(lambda d: d.update(archive=told)))
            s.items.extend([0, named("soraoto.archive", a)] for a in archives)
            return s.bytes()

        good = packed([("ui/main.soraotoui", "ui A {}"), ("docs/guide.md", "x" * 100)], compression=zipfile.ZIP_DEFLATED)
        self.assertEqual(failures(having(good), static_only=True), {})
        broken = packed([("docs/guide.md", b"soraoto" * 9)])
        for text, module in (
            ("more than one", having(good, good)),
            ("differs from the section", having(good, told=False)),
            ("differs from the section", having()),
            ("not a ZIP", having(b"PK")),
            ("not a path", having(packed([("ui/../x", "")]))),
            ("not a path", having(packed([("/ui/x", "")]))),
            ("only ui, resources and docs", having(packed([("main.txt", "")]))),
            ("more than 200 times", having(packed([("ui/x", bytes(1 << 20))], compression=zipfile.ZIP_DEFLATED))),
            ("stored and deflated", having(packed([("ui/x", "x")], compression=zipfile.ZIP_BZIP2))),
            ("more than 4096", having(packed([(f"ui/{i}", "") for i in range(4097)]))),
            ("Bad CRC", having(broken.replace(b"soraoto" * 9, b"soraotp" * 9))),
        ):
            with self.subTest(text):
                self.expect("archive", text, module)

    def test_licenses(self):
        own, part = {"license": "MIT", "text": "x"}, {"name": "A", "license": "MIT OR Apache-2.0", "file": "docs/licenses/a.txt"}

        def having(license=own, parts=(), files=()):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as z:
                for path in files:
                    z.writestr(path, "x")
            s = Sections(self.described(lambda d: d.update(license=license, third_party=parts if parts is None else list(parts), archive=bool(files))))
            if files:
                s.items.append([0, named("soraoto.archive", out.getvalue())])
            return s.bytes()

        self.assertEqual(failures(having(parts=[part], files=["docs/licenses/a.txt"]), static_only=True), {})
        for text, module in (
            ("license is missing", having(None)),
            ("third_party is missing", having(parts=None)),
            ("not an SPDX expression", having({**own, "license": "MIT or so"})),
            ("either text or file", having({"license": "MIT"})),
            ("either text or file", having({**own, "file": "docs/licenses/a.txt"}, files=["docs/licenses/a.txt"])),
            ("more than 4096", having({**own, "text": "x" * 4097})),
            ("https", having({**own, "url": "javascript:a"})),
            ("needs a name", having(parts=[own])),
            ("the archive has no", having(parts=[part], files=["docs/licenses/b.txt"])),
            ("the archive has no", having(parts=[{**part, "file": "docs/guide.md"}], files=["docs/guide.md"])),
        ):
            with self.subTest(text):
                self.expect("licenses", text, module)

    def test_interface(self):
        def with_source(text):
            data = text.encode() if isinstance(text, str) else text
            return self.edited(lambda s: s.items.append([0, named("soraoto.interface", data)]))

        self.assertEqual(failures(with_source(INTERFACE), static_only=True), {})
        for text, source in (
            ("not UTF-8", b"\xff\n"),
            ("normalised", INTERFACE.replace("\n", "\r\n")),
            ("normalised", INTERFACE.rstrip("\n")),
            ("executable construct 'track'", INTERFACE.replace("  // comment", "  track Lead {}")),
            ("version differs", INTERFACE.replace("0.1.0", "0.1.1")),
            ("kind differs", INTERFACE.replace("kind: instrument", "kind: effect")),
            ("level: id differs", INTERFACE.replace("id: 1 ", "id: 7 ")),
            ("level: default differs", INTERFACE.replace("0.25", "0.3")),
            ("release: range differs", INTERFACE.replace("5ms..", "6ms..")),
            ("release: scale differs", INTERFACE.replace("logarithmic", "linear")),
            ("wave: enum values differs", INTERFACE.replace("sine soft_square", "sine saw")),
            ("extra: not in the descriptor", INTERFACE.replace("parameter wave", "parameter extra: Bool { id: 8 default: true }\n  parameter wave")),
            ("wave: missing", "\n".join(l for l in INTERFACE.split("\n") if "parameter wave" not in l)),
        ):
            with self.subTest(text):
                self.expect("interface", text, with_source(source))
        twice = self.edited(lambda s: [s.items.append([0, named("soraoto.interface", INTERFACE.encode())]) for _ in range(2)])
        self.expect("interface", "more than one", twice)

    def test_command_line(self):
        def run(*args, flags=()):
            return subprocess.run([sys.executable, *flags, str(SCRIPT), *map(str, args)], capture_output=True, text=True).returncode

        good = MODULES / "tone.wasm"
        with tempfile.TemporaryDirectory() as folder:
            bad, out = Path(folder, "bad.wasm"), Path(folder, "out.json")
            bad.write_bytes(self.tone[:-5])
            self.assertEqual(run(good, "--static-only", "--json", out), 0)
            result = abi.json.loads(out.read_text())
            self.assertEqual((result["abi"], result["revision"], result["results"][0]["result"]), ("1.0", abi.REVISION, "pass"))
            self.assertEqual(run(good, bad, "--static-only"), 1)
            self.assertEqual(run(Path(folder, "none.wasm")), 2)
        # Without site-packages there is no wasmtime: never a pass.
        self.assertEqual(run(good, flags=["-S", "-I"]), 2)


@unittest.skipIf(not HAS_WASMTIME and "SORAOTO_STATIC_ONLY" in os.environ, "static only")
class Dynamic(unittest.TestCase):
    def test_examples_conform_and_make_sound(self):
        import wasmtime

        for name in ("tone", "echo", "faults", "sketch"):
            data = (MODULES / f"{name}.wasm").read_bytes()
            self.assertEqual(failures(data), {}, name)
            m, link, d, _ = abi.static_checks(data, abi.Report())
            plugin = abi.Plugin(abi.Sandbox(wasmtime, data, m, link), d)
            plugin.run_to_processing()
            self.assertTrue(any(any(b) for out in abi.render([plugin], [1], d)[0] for b in out.values()), f"{name} is silent")

    def test_a_package_with_a_renderer_conforms(self):
        # The modules that this file needs are all built by engine/build.ts.
        self.assertEqual(failures((MODULES / "singer.soraotoplug").read_bytes()), {})

    def test_services_are_run(self):
        data = (MODULES / "sketch.wasm").read_bytes()
        d = abi.cbor_decode(next(b for n, b in abi.Module(data).customs if n == "soraoto.plugin.v1"))
        for text, fields in (("GET_STATE song, which the descriptor does not have,", {"state_targets": ["user"]}), ("canvas other", {"canvases": [{"id": "other", "description": "", "parameters": [], "queues": []}]})):
            s = Sections(data)
            s.custom("soraoto.plugin.v1")[1] = named("soraoto.plugin.v1", abi.cbor_encode({**d, **fields}))
            with self.subTest(text):
                self.assertIn(text, failures(s.bytes()).get("services", ""))

    def test_faults(self):
        data = (MODULES / "faults.wasm").read_bytes()
        marker = b"SORAOTO-FAULT:00"
        self.assertEqual(data.count(marker), 1)
        for number, rule, text in (
            (1, "instances", "static data"),
            (2, "process", "NaN"),
            (3, "process", "outside its instance"),
            (4, "process", "outside its instance"),
            (5, "process", "process trapped"),
            (6, "process", "latency_samples returned -1"),
            (7, "process", "tail_samples returned -2"),
            (8, "process", "process trapped"),
            (10, "abi-version", "0x00020000"),
            (11, "layout", "align 24"),
            (12, "lifecycle", "outside its instance"),
            (13, "layout", "accepted"),
            (14, "control", "differs from the soraoto.plugin.v1"),
            (15, "control", "accepted"),
            (16, "parameters", "must fail and change nothing"),
            (17, "control", "short buffer"),
            (18, "lifecycle", "activate before CONFIGURE returned 0"),
            (19, "process", "output_events"),
        ):
            with self.subTest(number):
                found = failures(data.replace(marker, b"SORAOTO-FAULT:%02d" % number), seconds=1.0 if number == 8 else 60.0)
                self.assertIn(rule, found)
                self.assertIn(text, found[rule])


if __name__ == "__main__":
    if len(sys.argv) > 1 and not sys.argv[1].startswith("-"):
        MODULES = Path(sys.argv.pop(1))
    unittest.main()
