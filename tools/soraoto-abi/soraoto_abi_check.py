#!/usr/bin/env python3
"""Checks that a WASM module, alone or in a .soraotoplug, follows soraotoDSL Plugin ABI 1.0.

This single file is all that is needed: copy it into any plugin repository.

    python3 soraoto_abi_check.py plugin.wasm                   static and dynamic checks
    python3 soraoto_abi_check.py plugin.wasm --static-only     standard library only
    python3 soraoto_abi_check.py plugin.wasm --json report.json

The dynamic checks need `pip install wasmtime`.
Exit code: 0 conforming, 1 not conforming, 2 incomplete (wrong usage or no wasmtime).
Running one module on several threads at once is not checked here.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import re
import struct
import sys
import unicodedata
import zipfile
import zlib

ABI = "1.0"
ABI_NUMBER = 0x0001_0000
REVISION = 1
PAGE = 65536

# ---------------------------------------------------------------- report


# Longest answer to a control query that is read. The descriptor of a large instrument has more than 100 KB.
MAX_RESPONSE = 1 << 20


class Report:
    def __init__(self):
        self.failures: list[dict] = []
        self.passed: list[str] = []

    def rule(self, name: str, problems) -> bool:
        """Records one rule. `problems` holds a message for each violation."""
        problems = [str(p) for p in problems if p]
        if problems:
            self.failures.append({"rule": name, "problems": problems})
        elif name not in self.passed:
            self.passed.append(name)
        return not problems


class Malformed(Exception):
    pass


# ---------------------------------------------------------------- binary format


class Bytes:
    def __init__(self, data: bytes, pos: int = 0, end: int | None = None):
        self.data, self.pos, self.end = data, pos, len(data) if end is None else end

    def take(self, n: int) -> bytes:
        if n < 0 or self.pos + n > self.end:
            raise Malformed(f"unexpected end at byte {self.pos}")
        self.pos += n
        return self.data[self.pos - n : self.pos]

    def byte(self) -> int:
        return self.take(1)[0]

    def u(self) -> int:
        value = shift = 0
        while True:
            b = self.byte()
            value |= (b & 127) << shift
            shift += 7
            if b < 128:
                return value
            if shift > 63:
                raise Malformed(f"integer too long at byte {self.pos}")

    def s(self) -> int:
        value = shift = 0
        while True:
            b = self.byte()
            value |= (b & 127) << shift
            shift += 7
            if b < 128:
                return value - (1 << shift) if b & 64 else value
            if shift > 70:
                raise Malformed(f"integer too long at byte {self.pos}")

    def name(self) -> str:
        return self.take(self.u()).decode("utf-8")

    def done(self) -> bool:
        return self.pos >= self.end


VALUE = {0x7F: "i32", 0x7E: "i64", 0x7D: "f32", 0x7C: "f64", 0x7B: "v128", 0x70: "funcref", 0x6F: "externref"}


class Module:
    """The parts of a core module the rules look at."""

    def __init__(self, data: bytes):
        self.data = data
        self.types, self.imports, self.functions, self.exports, self.customs = [], [], [], {}, []
        self.tables, self.memories, self.globals, self.code, self.segments = 0, 0, [], [], []
        self.start = None
        self.features: dict[str, list[int]] = {}
        self.shared_flag_at: int | None = None
        r = Bytes(data)
        if r.take(8) != b"\0asm\1\0\0\0":
            raise Malformed("not a core WebAssembly module")
        while not r.done():
            section, size = r.byte(), r.u()
            body = Bytes(data, r.pos, r.pos + size)
            r.take(size)
            handler = {0: self._custom, 1: self._types, 2: self._imports, 3: self._functions, 4: self._tables, 5: self._memories, 6: self._globals, 7: self._exports, 8: self._start, 10: self._code, 11: self._data}.get(section)
            if handler:
                handler(body)
            elif section not in (9, 12):
                raise Malformed(f"unknown section {section}")

    def _custom(self, r):
        self.customs.append((r.name(), r.data[r.pos : r.end]))

    def _types(self, r):
        for _ in range(r.u()):
            if r.byte() != 0x60:
                raise Malformed("only function types are allowed")
            self.types.append(tuple(tuple(VALUE.get(r.byte(), "?") for _ in range(r.u())) for _ in range(2)))

    def _limits(self, r):
        flags = r.byte()
        return flags, r.u(), r.u() if flags & 1 else None

    def _imports(self, r):
        for _ in range(r.u()):
            module, name, kind = r.name(), r.name(), r.byte()
            if kind == 0:
                info = ("func", self.types[r.u()])
            elif kind == 1:
                element = VALUE.get(r.byte(), "?")
                info = ("table", element, self._limits(r))
            elif kind == 2:
                at = r.pos
                info = ("memory", self._limits(r))
                if (module, name) == ("env", "memory"):
                    self.shared_flag_at = at
            elif kind == 3:
                info = ("global", VALUE.get(r.byte(), "?"), r.byte())
            else:
                info = ("tag",)
                r.take(1), r.u()
            self.imports.append((module, name, info))

    def _functions(self, r):
        self.functions = [r.u() for _ in range(r.u())]

    def _tables(self, r):
        self.tables = r.u()

    def _memories(self, r):
        self.memories = r.u()

    def _globals(self, r):
        for _ in range(r.u()):
            kind, mutable = VALUE.get(r.byte(), "?"), r.byte()
            self._body(r, None)
            self.globals.append((kind, mutable))

    def _exports(self, r):
        for _ in range(r.u()):
            name = r.name()
            self.exports[name] = (r.byte(), r.u())

    def _start(self, r):
        self.start = r.u()

    def _data(self, r):
        for _ in range(r.u()):
            mode = r.u()
            if mode == 2:
                r.u()
            if mode != 1:
                self._body(r, None)
            size = r.u()
            r.take(size)
            self.segments.append(size)

    def _code(self, r):
        first = sum(i[2][0] == "func" for i in self.imports)
        for index in range(r.u()):
            size = r.u()
            body = Bytes(r.data, r.pos, r.pos + size)
            r.take(size)
            for _ in range(body.u()):
                body.u(), body.byte()
            self._body(body, first + index)

    def _use(self, feature: str, function):
        users = self.features.setdefault(feature, [])
        if function is not None and function not in users:
            users.append(function)

    def _memarg(self, r, function):
        if r.u() & 64:
            r.u()
            self._use("multiple memories", function)
        r.u()

    def _body(self, r, function):
        """Walks instructions up to the matching end."""
        depth = 1
        while depth:
            op = r.byte()
            if op in (2, 3, 4):
                r.s()
                depth += 1
            elif op == 0x0B:
                depth -= 1
            elif op in (0x0C, 0x0D, 0x10, 0xD2) or 0x20 <= op <= 0x26:
                r.u()
            elif op == 0x0E:
                for _ in range(r.u() + 1):
                    r.u()
            elif op == 0x11:
                r.u(), r.u()
            elif op == 0x1C:
                r.take(r.u())
            elif 0x28 <= op <= 0x3E:
                self._memarg(r, function)
            elif op in (0x3F, 0x40):
                r.u()
                if op == 0x40:
                    self._use("memory.grow", function)
            elif op == 0x41 or op == 0x42:
                r.s()
            elif op == 0x43:
                r.take(4)
            elif op == 0x44:
                r.take(8)
            elif op == 0xD0:
                r.s()
            elif op in (0, 1, 5, 0x0F, 0x1A, 0x1B, 0xD1) or 0x45 <= op <= 0xC4:
                pass
            elif op == 0xFC:
                sub = r.u()
                for _ in range({8: 2, 9: 1, 10: 2, 11: 1, 12: 2, 13: 1, 14: 2, 15: 1, 16: 1, 17: 1}.get(sub, 0)):
                    r.u()
                if sub > 17:
                    raise Malformed(f"unknown instruction 0xfc {sub}")
            elif op == 0xFD:
                self._simd(r, r.u(), function)
            elif op == 0xFE:
                sub = r.u()
                if sub == 3:
                    r.byte()
                else:
                    self._memarg(r, function)
                self._use("atomic wait" if sub in (1, 2) else "atomics", function)
            else:
                names = {0x12: "tail call", 0x13: "tail call", 0x14: "typed references", 0x15: "typed references", 0xFB: "GC"}
                raise Malformed(f"forbidden instruction 0x{op:02x} ({names.get(op, 'exception handling or unknown')})")

    def _simd(self, r, sub, function):
        self._use("relaxed-simd" if sub >= 0x100 else "simd128", function)
        if sub <= 11 or sub in (92, 93):
            self._memarg(r, function)
        elif sub in (12, 13):
            r.take(16)
        elif 21 <= sub <= 34:
            r.byte()
        elif 84 <= sub <= 91:
            self._memarg(r, function)
            r.byte()

    def signature(self, function: int):
        imported = [i[2][1] for i in self.imports if i[2][0] == "func"]
        return imported[function] if function < len(imported) else self.types[self.functions[function - len(imported)]]


def dylink(data: bytes) -> dict:
    out = {"mem": (0, 0), "table": (0, 0), "needed": []}
    r = Bytes(data)
    while not r.done():
        kind, size = r.byte(), r.u()
        body = Bytes(data, r.pos, r.pos + size)
        r.take(size)
        if kind == 1:
            out["mem"], out["table"] = (body.u(), body.u()), (body.u(), body.u())
        elif kind == 2:
            out["needed"] = [body.name() for _ in range(body.u())]
    return out


# ---------------------------------------------------------------- CBOR (spec §61.1)


def cbor_encode(v) -> bytes:
    def head(major, n):
        for info, size, code in ((24, 1, "B"), (25, 2, "H"), (26, 4, "I"), (27, 8, "Q")):
            if n < 24:
                return bytes([major << 5 | n])
            if n < 1 << (8 * size):
                return bytes([major << 5 | info]) + struct.pack(">" + code, n)
        raise ValueError(n)

    if v is None or isinstance(v, bool):
        return {None: b"\xf6", False: b"\xf4", True: b"\xf5"}[v]
    if isinstance(v, int):
        return head(0, v) if v >= 0 else head(1, -1 - v)
    if isinstance(v, float):
        return b"\xfb" + struct.pack(">d", v + 0.0)
    if isinstance(v, str):
        return head(3, len(v.encode())) + v.encode()
    if isinstance(v, list):
        return head(4, len(v)) + b"".join(map(cbor_encode, v))
    return head(5, len(v)) + b"".join(cbor_encode(k) + cbor_encode(v[k]) for k in sorted(v, key=str.encode))


def cbor_decode(data: bytes):
    """Decodes one item and rejects everything but the canonical encoding."""
    r = Bytes(data)

    def item():
        b = r.byte()
        major, info = b >> 5, b & 31
        if major == 7:
            if info in (20, 21, 22):
                return {20: False, 21: True, 22: None}[info]
            if info == 27:
                return struct.unpack(">d", r.take(8))[0]
            raise Malformed(f"CBOR simple value or short float at byte {r.pos}")
        if info > 27 or major == 6:
            raise Malformed(f"CBOR tag or indefinite length at byte {r.pos}")
        n = info if info < 24 else int.from_bytes(r.take(1 << (info - 24)), "big")
        if major < 2:
            return n if major == 0 else -1 - n
        if major == 2:
            return r.take(n)
        if major == 3:
            text = r.take(n).decode("utf-8")
            if unicodedata.normalize("NFC", text) != text:
                raise Malformed(f"text is not NFC: {text!r}")
            return text
        if major == 4:
            return [item() for _ in range(n)]
        out = {}
        for _ in range(n):
            key = item()
            if not isinstance(key, str) or key in out:
                raise Malformed(f"CBOR key {key!r} is not text or is repeated")
            out[key] = item()
        return out

    try:
        value = item()
        if not r.done():
            raise Malformed("bytes after the CBOR item")
        if _has_bytes(value) is False and cbor_encode(value) != data:
            raise Malformed("not the canonical CBOR encoding")
    except (UnicodeDecodeError, RecursionError, ValueError) as e:
        raise Malformed(str(e)) from e
    return value


def _has_bytes(v) -> bool:
    if isinstance(v, dict):
        return any(map(_has_bytes, v.values()))
    return any(map(_has_bytes, v)) if isinstance(v, list) else isinstance(v, bytes)


# ---------------------------------------------------------------- static rules

I32, I64 = "i32", "i64"
EXPORTS = {
    "soraoto_plugin_abi_version": ((), (I32,)),
    "soraoto_plugin_layout": ((I32,) * 3, (I32,)),
    "soraoto_plugin_create": ((I32,) * 3, (I32,)),
    "soraoto_plugin_destroy": ((I32,), ()),
    "soraoto_plugin_control": ((I32,) * 6, (I32,)),
    "soraoto_plugin_activate": ((I32,), (I32,)),
    "soraoto_plugin_deactivate": ((I32,), ()),
    "soraoto_plugin_start_processing": ((I32,), (I32,)),
    "soraoto_plugin_stop_processing": ((I32,), ()),
    "soraoto_plugin_process": ((I32,) * 2, (I32,)),
    "soraoto_plugin_reset": ((I32,), ()),
    "soraoto_plugin_latency_samples": ((I32,), (I32,)),
    "soraoto_plugin_tail_samples": ((I32,), (I64,)),
}
HOST = {
    "log": ((I32,) * 3, ()),
    "asset_open": ((I32,) * 2, (I32,)),
    "asset_size": ((I32,), (I64,)),
    "asset_read": ((I32, I64, I32, I32), (I32,)),
    "asset_close": ((I32,), ()),
    "host_query": ((I32,) * 2, (I32,)),
    "system_time_ns": ((), (I64,)),
    "host_request": ((I32, I64, I64, I64), (I32,)),
    "progress_begin": ((I32,) * 3, (I64,)),
    "progress_update": ((I64, "f64"), (I32,)),
    "progress_end": ((I64, I32), (I32,)),
}


def check_imports(m: Module):
    for module, name, info in m.imports:
        label = f"{module}.{name}"
        if module == "soraoto_host_v1":
            if name not in HOST:
                yield f"{label} is not a Host function"
            elif info != ("func", HOST[name]):
                yield f"{label} has the wrong signature"
        elif label == "env.memory":
            flags, _, maximum = info[1] if info[0] == "memory" else (0, 0, 0)
            if flags != 3 or maximum != 65536:
                yield "env.memory must be a shared memory32 with a declared maximum of 65536 pages"
        elif label == "env.__indirect_function_table":
            if info[:2] != ("table", "funcref"):
                yield f"{label} must be a funcref table"
        elif label in ("env.__memory_base", "env.__table_base", "env.__stack_pointer"):
            if info != ("global", I32, int(name == "__stack_pointer")):
                yield f"{label} has the wrong type or mutability"
        else:
            yield f"{label} is not allowed"
    if not any(i[:2] == ("env", "memory") for i in m.imports):
        yield "env.memory is not imported"


def check_exports(m: Module):
    for name, wanted in EXPORTS.items():
        kind, index = m.exports.get(name, (None, None))
        if kind is None:
            yield f"{name} is missing"
        elif kind != 0:
            yield f"{name} is not a function"
        elif m.signature(index) != wanted:
            yield f"{name} has signature {m.signature(index)}, expected {wanted}"
    for name, (kind, _) in m.exports.items():
        if kind == 2:
            yield f"memory is exported as {name}"


def check_state(m: Module, link: dict):
    if m.memories:
        yield "the module defines a memory"
    if m.tables:
        yield "the module defines a table"
    if sum(mutable for _, mutable in m.globals) > 1:
        # The linker itself adds one, __tls_base.
        yield "the module defines mutable globals"
    size, align = link["mem"]
    padding = len(m.segments) * ((1 << align) - 1)
    if size > sum(m.segments) + 4 + padding:
        yield f"{size - sum(m.segments)} bytes of static data are uninitialised (.bss); keep state in the instance block"


def check_instructions(m: Module):
    if "simd128" not in m.features:
        yield "no simd128 instruction"
    for feature in ("memory.grow", "relaxed-simd", "multiple memories"):
        if feature in m.features:
            yield f"{feature} is used in function {m.features[feature]}"
    waits = [f for f in m.features.get("atomic wait", []) if f != m.start]
    if waits:
        yield f"memory.atomic.wait outside the start function, in function {waits}"


KINDS = {"instrument", "sampler", "effect", "generator", "analyzer", "event_effect", "hybrid"}
LISTS = """compatible_plugin_ids required_wasm_features required_host_features optional_host_features
process_context_requirements process_modes io_modes kinds units audio_buses event_buses routing_hints parameters controllers
note_expressions articulations key_switches physical_ui_mappings orchestral_articulations controller_mappings
remote_representations data_exchange_queues parameter_aliases factory_presets program_lists""".split()
WASM_FEATURES = {"simd128", "shared-memory", "bulk-memory", "sign-extension", "multi-value"}
PARAM_FIELDS = """id path name unit_id type unit default min max enum_values scale interpolation automation modulation read_only
hidden meter bypass program_selector wrap_around list""".split()


def uint(v, bits=32):
    return isinstance(v, int) and not isinstance(v, bool) and 0 <= v < 1 << bits


def check_descriptor(d):
    if not isinstance(d, dict):
        yield "the descriptor is not a map"
        return
    problems = []

    def need(ok, text):
        if not ok:
            problems.append(text)

    need((d.get("abi_major"), d.get("abi_minor")) == (1, 0), "abi_major / abi_minor must be 1 / 0")
    ident = d.get("id")
    label = r"[A-Za-z0-9][A-Za-z0-9_-]*"
    need(isinstance(ident, str) and 3 <= len(ident) <= 255 and re.fullmatch(rf"{label}(\.{label})+", ident), f"id {ident!r} is not a reverse-DNS name")
    for key in ("vendor", "name"):
        need(isinstance(d.get(key), str) and d[key], f"{key} must be text")
    need(re.fullmatch(r"(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?", str(d.get("version"))), "version must be SemVer")
    for key in LISTS:
        need(isinstance(d.get(key), list), f"{key} must be a list")
    for key in ("supports_f64", "supports_in_place", "deterministic_dsp", "distributable"):
        need(isinstance(d.get(key), bool), f"{key} must be a Bool")
    need("max_instances" in d and (d["max_instances"] is None or (uint(d["max_instances"]) and d["max_instances"])), "max_instances must be null or at least 1")
    need(d.get("prefetch_support") in ("never", "supported", "state_dependent"), "prefetch_support is invalid")
    for key in ("event_output", "host_requests", "asset_requests", "data_exchange_packets"):
        need(uint(d.get(f"max_{key}_per_block")), f"max_{key}_per_block must be UInt32")
    if problems:
        yield from problems
        return
    need(d["kinds"] and set(d["kinds"]) <= KINDS, f"kinds {d['kinds']} is empty or unknown")
    need(d["process_modes"] and set(d["process_modes"]) <= {"realtime", "offline"}, "process_modes is empty or unknown")
    need(d["io_modes"] and set(d["io_modes"]) <= {"simple", "advanced", "offline"}, "io_modes is empty or unknown")
    need(set(d["required_wasm_features"]) <= WASM_FEATURES, "required_wasm_features has an unknown value")
    need({"simd128", "shared-memory"} <= set(d["required_wasm_features"]), "required_wasm_features must include simd128 and shared-memory")

    def unique(key, values):
        repeated = sorted({repr(v) for v in values if values.count(v) > 1})
        need(not repeated, f"{key}: repeated {', '.join(repeated)}")

    for key in ("units", "audio_buses", "event_buses", "parameters", "controllers", "articulations", "factory_presets", "program_lists"):
        if not all(isinstance(e, dict) and uint(e.get("id")) for e in d[key]):
            problems.append(f"{key}: every entry needs a UInt32 id")
        else:
            unique(f"{key} id", [e["id"] for e in d[key]])
    if problems:
        yield from problems
        return
    unique("bus id", [b["id"] for b in d["audio_buses"] + d["event_buses"]])
    units = {u["id"] for u in d["units"]}
    need(units, "units is empty")
    for key in ("audio_buses", "event_buses", "parameters"):
        for e in d[key]:
            need(e.get("unit_id") in units, f"{key} {e['id']}: unknown unit {e.get('unit_id')}")
    for b in d["audio_buses"]:
        where = f"audio bus {b['id']}"
        need(b.get("direction") in ("input", "output"), f"{where}: direction")
        need(b.get("role") in ("main", "aux", "sidechain", "analysis", "control", "custom", "rendered"), f"{where}: role")
        need(b.get("sample_semantics") in ("audio", "control_voltage"), f"{where}: sample_semantics")
        need(isinstance(b.get("default_active"), bool) and isinstance(b.get("required"), bool), f"{where}: default_active / required")
        layouts = b.get("supported_layouts")
        need(isinstance(layouts, list) and layouts and all(channels(x) for x in layouts), f"{where}: supported_layouts")
        if b.get("direction") == "output" and b.get("role") == "aux":
            need(isinstance(b.get("path"), str) and re.fullmatch("[a-z][a-z0-9_]*", b["path"]) and b["path"] != "main", f"{where}: path")
            need(b.get("default_active") is False and b.get("required") is False, f"{where}: an aux output is neither required nor active by default")
    others = [b.get("path") for b in d["audio_buses"] if b.get("direction") == "output" and b.get("role") == "aux"]
    need(len(others) <= 32, "audio_buses: at most 32 aux outputs")
    unique("aux output path", others)
    for b in d["event_buses"]:
        where = f"event bus {b['id']}"
        need(b.get("direction") in ("input", "output"), f"{where}: direction")
        need(uint(b.get("channel_count"), 16) and 1 <= b["channel_count"] <= 65534, f"{where}: channel_count")
        need(isinstance(b.get("dialects"), list) and b["dialects"], f"{where}: dialects")
    unique("parameter path", [p.get("path") for p in d["parameters"]])
    for p in d["parameters"]:
        problems.extend(f"parameter {p['id']} ({p.get('path')}): {t}" for t in check_parameter(p))
    for f in d["factory_presets"]:
        need(isinstance(f.get("meta"), dict), f"factory preset {f['id']}: meta")
    for q in d["program_lists"]:
        programs = q.get("programs")
        if not isinstance(programs, list) or not all(isinstance(p, dict) and uint(p.get("id")) for p in programs):
            problems.append(f"program list {q['id']}: programs")
        else:
            unique(f"program list {q['id']}: program id", [p["id"] for p in programs])
    yield from problems


def channels(layout) -> int:
    """Channel count of a ChannelLayout, or 0 when it is not usable here."""
    if not isinstance(layout, dict):
        return 0
    kind = layout.get("kind")
    if isinstance(layout.get("channels"), list):
        return len(layout["channels"])
    if kind == "ambisonic" and uint(layout.get("order"), 8):
        return (layout["order"] + 1) ** 2
    return next((layout[k] for k in ("count", "channel_count") if uint(layout.get(k), 8)), 0)


def check_parameter(p: dict):
    missing = [f for f in PARAM_FIELDS if f not in p]
    if missing:
        yield f"missing {', '.join(missing)}"
        return
    kind, low, high, default = p["type"], p["min"], p["max"], p["default"]
    number = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    scale = p["scale"].get("kind") if isinstance(p["scale"], dict) else None
    modulation = p["modulation"].get("kind") if isinstance(p["modulation"], dict) else None
    if not isinstance(p["path"], str) or not p["path"]:
        yield "path must be text"
    if p["interpolation"] not in ("step", "linear") or p["automation"] not in ("none", "sample_accurate"):
        yield "interpolation / automation"
    if modulation not in ("none", "control", "audio"):
        yield "modulation"
    if kind in ("int", "float"):
        if not (number(low) and number(high) and low < high):
            yield "needs min < max"
        elif not number(default) or not low <= default <= high:
            yield f"default {default} is outside {low}..{high}"
        elif scale == "log" and low <= 0:
            yield "a log scale needs a positive range"
    elif kind == "bool":
        if not isinstance(default, bool):
            yield "default must be a Bool"
    elif kind == "enum":
        values = p["enum_values"]
        if not isinstance(values, list) or not values or len(set(values)) != len(values):
            yield "enum_values must be a list of distinct names"
        elif default not in values and not (uint(default) and default < len(values)):
            yield f"default {default!r} is not an enum value"
    elif kind != "string":
        yield f"unknown type {kind!r}"
    if scale not in ("linear", "log", "power", "piecewise"):
        yield "scale"
    if kind != "float" and modulation == "audio":
        yield "audio-rate modulation on a discrete type"


UNITS = {"hz": 1, "khz": 1000, "s": 1, "ms": 0.001, "us": 1e-6, "db": 1, "bpm": 1, "st": 1, "ct": 1, "cent": 1, "semitone": 1, "%": 0.01, "": 1}


def check_interface(data: bytes, d: dict):
    """Compares `soraoto.interface` with the descriptor fields both contain (§24.11)."""
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        yield "not UTF-8"
        return
    if text.startswith("\ufeff") or "\r" in text or not text.endswith("\n") or "\0" in text or unicodedata.normalize("NFC", text) != text:
        yield "source is not normalised (UTF-8 without BOM, NFC, LF, final LF)"
    text = re.sub(r"//[^\n]*|/\*.*?\*/", "", text, flags=re.S)
    bare = re.sub(r'"[^"\n]*"', '""', text)
    executable = re.search(r"^\s*(project|track|notes|drums|lyrics|pattern|macro|fn|import)\b(?!\s*:)", bare, re.M)
    if executable:
        yield f"executable construct {executable.group(1)!r}"
    top = re.split(r"\bparameter\s", text, maxsplit=1)[0]
    if not re.match(r"\s*plugin\s+interface\s+\w+\s*\{", text):
        yield "does not start with a plugin interface declaration"
    for key, wanted in (("abi", ABI), ("id", d["id"]), ("name", d["name"]), ("version", d["version"])):
        found = re.search(rf'\b{key}\s*:\s*"([^"]*)"', top)
        if not found or found.group(1) != wanted:
            yield f"{key} differs from the descriptor ({found and found.group(1)!r}, {wanted!r})"
    kind = re.search(r"\bkind\s*:\s*(\w+)", top)
    if not kind or [kind.group(1)] != d["kinds"]:
        yield "kind differs from the descriptor"
    enums = {n: v.replace(",", " ").split() for n, v in re.findall(r"\benum\s+(\w+)\s*\{([^}]*)\}", text)}
    known = {p["path"]: p for p in d["parameters"]}
    seen_paths, seen_ids = set(), set()

    def scalar(token):
        found = re.fullmatch(r"([-+]?[\d.]+(?:e[-+]?\d+)?)([a-z%]*)", token, re.I)
        return float(found.group(1)) * UNITS[found.group(2).lower()] if found and found.group(2).lower() in UNITS else token

    for path, kind, body in re.findall(r"\bparameter\s+([\w.]+)\s*:\s*([^\s{]+)\s*\{([^}]*)\}", text):
        fields = dict(re.findall(r"(\w+)\s*:\s*(\"[^\"]*\"|[^\s}]+)", body))
        where = f"parameter {path}"
        if path in seen_paths or fields.get("id") in seen_ids:
            yield f"{where}: repeated path or id"
        seen_paths.add(path), seen_ids.add(fields.get("id"))
        p = known.get(path)
        if p is None:
            yield f"{where}: not in the descriptor"
            continue
        values = enums.get(kind[5:-1]) if kind.startswith("Enum<") else None
        want = {"Bool": "bool", "Int": "int", "String": "string"}.get(kind, "enum" if kind.startswith("Enum<") else "float")
        checks = {"id": fields.get("id") == str(p["id"]), "type": want == p["type"], "enum values": values == (p["enum_values"] if values is not None else None)}
        checks["automation"] = fields.get("automation", "none") == p["automation"]
        checks["scale"] = {"logarithmic": "log"}.get(fields.get("scale"), "linear") == p["scale"]["kind"]
        if want == "float":
            checks["modulation"] = fields.get("modulation", "none") == p["modulation"]["kind"]
        elif fields.get("modulation") == "audio":
            checks["modulation"] = False
        default = scalar(fields.get("default", ""))
        actual = p["default"]
        if want == "bool":
            checks["default"] = fields.get("default") == str(actual).lower()
        elif want == "enum":
            checks["default"] = fields.get("default") in (actual, (values or [None])[actual] if uint(actual) and actual < len(values or []) else actual)
        else:
            checks["default"] = isinstance(default, float) and math.isclose(default, actual, rel_tol=1e-9, abs_tol=1e-12)
        if ".." in fields.get("range", ""):
            ends = [scalar(t) for t in fields["range"].split("..")]
            checks["range"] = all(isinstance(a, float) and isinstance(b, (int, float)) and math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-12) for a, b in zip(ends, (p["min"], p["max"])))
        for name, ok in checks.items():
            if not ok:
                yield f"{where}: {name} differs from the descriptor"
    for path in sorted(known.keys() - seen_paths):
        yield f"parameter {path}: missing from the interface"


# Operations that a command must not be named like, as a screen has them already.
ACTIONS = {"set", "reset", "show", "import", "save", "copy", "preset", "save_preset", "play"}
TYPES = {"none", "bool", "int", "float", "string", "bytes", "files", "choices", "file"}


def check_services(d: dict):
    """The optional fields for states, files, commands and drawings."""
    lists = {}
    for key in ("state_targets", "file_slots", "commands", "canvases"):
        lists[key] = d.get(key) or []
        if not isinstance(lists[key], list):
            yield f"{key} must be a list"
            return
    for key in ("file_slots", "commands", "canvases"):
        ids = [e.get("id") if isinstance(e, dict) else None for e in lists[key]]
        if not all(isinstance(i, str) and re.fullmatch(r"[^\W\d]\w*", i) for i in ids) or len(set(ids)) != len(ids):
            yield f"{key}: every entry needs a name of its own as id"
            return
    for slot in lists["file_slots"]:
        url = slot.get("terms_url")
        if url is not None and not (isinstance(url, str) and re.match(r"https://[^/\s]", url)):
            yield f"file_slots: {slot['id']} needs an https address as terms_url"
        if not isinstance(slot.get("writable", False), (bool, type(None))):
            yield f"file_slots: writable of {slot['id']} must be a Bool"
    if d.get("archive") not in (None, True, False):
        yield "archive must be a Bool"
    if not set(map(str, lists["state_targets"])) <= {"song", "user"}:
        yield "state_targets has an unknown value"
    schema = d.get("state_schema")
    if lists["state_targets"] and not (isinstance(schema, dict) and all(isinstance(schema.get(t), list) for t in ("song", "user"))):
        yield "state_targets needs a state_schema with song and user"
    parameters = {p["id"] for p in d["parameters"]}
    yield from check_renderer(d)
    for c in lists["commands"]:
        where = f"command {c['id']}"
        if c["id"] in ACTIONS:
            yield f"{where}: this is the name of an action"
        if not (uint(c.get("timeout_ms")) and 1 <= c["timeout_ms"] <= 600_000):
            yield f"{where}: timeout_ms must be from 1 to 600000"
        if c.get("result") not in TYPES - {"files"}:
            yield f"{where}: result is not a type"
        if not all(isinstance(p, dict) and isinstance(p.get("name"), str) and p.get("type") in TYPES - {"none", "choices", "file"} for p in c.get("parameters") or []):
            yield f"{where}: a parameter needs a name and a type"
    for c in lists["canvases"]:
        if not set(c.get("parameters") or []) <= parameters:
            yield f"canvas {c['id']}: unknown parameter"


def check_renderer(d: dict):
    """The program that makes sound ahead of time, and the bus where the plugin gets it."""
    buses, r = [b for b in d["audio_buses"] if b["role"] == "rendered"], d.get("renderer")
    if r is None:
        if buses:
            yield "a rendered bus needs a renderer"
        return
    if not isinstance(r, dict):
        yield "renderer must be a map"
        return
    pairs = r.get("outputs") or []
    if not isinstance(pairs, list) or not all(isinstance(p, dict) and uint(p.get("bus_id")) and uint(p.get("rendered_id")) for p in pairs):
        yield "renderer: outputs must have a bus_id and a rendered_id each"
        return
    if any(b["direction"] != "input" for b in buses) or sorted(b["id"] for b in buses) != sorted([p["rendered_id"] for p in pairs] + ([r["bus_id"]] if uint(r.get("bus_id")) else [])) or not uint(r.get("bus_id")):
        yield "renderer: bus_id and outputs must name each input bus with the role rendered once"
    if sorted(p["bus_id"] for p in pairs) != sorted(b["id"] for b in d["audio_buses"] if is_other(b)):
        yield "renderer: outputs must have each output with the role aux once"
    known = {p["id"] for p in d["parameters"] if p["type"] != "string"}
    if not isinstance(r.get("parameters"), list) or not all(uint(p) and p in known for p in r["parameters"]):
        yield "renderer: unknown parameter"
    for key, most in (("control_hz", 1000), ("timeout_ms", 600_000)):
        if not (uint(r.get(key)) and 1 <= r[key] <= most):
            yield f"renderer: {key} must be from 1 to {most}"
    if r.get("timeline") not in (None, "none", "tempo", "position"):
        yield "renderer: timeline must be none, tempo or position"


MOST_BYTES, MOST_FILES, MOST_RATIO = 64 << 20, 4096, 200


def spdx(expression: str) -> bool:
    """Whether it has the form of an SPDX expression. Names are not looked up."""
    depth, name, exception = 0, True, False
    for word in re.sub(r"([()])", r" \1 ", expression).split():
        if word == "(" and name and not exception:
            depth += 1
        elif word == ")" and not name and depth:
            depth -= 1
        elif word in ("AND", "OR") and not name:
            name, exception = True, False
        elif word == "WITH" and not name and not exception:
            name = exception = True
        elif name and word not in ("(", ")", "AND", "OR", "WITH") and re.fullmatch(r"[A-Za-z0-9.:-]+" + ("" if exception else r"\+?"), word):
            name = False
        else:
            return False
    return not name and not depth


def check_licenses(d: dict, files: dict):
    """§24.3. `files` has the sizes of the files in the archive."""
    own, others = d.get("license"), d.get("third_party")
    if not isinstance(own, dict):
        yield "license is missing"
    if not isinstance(others, list):
        yield "third_party is missing"
    for i, l in enumerate([own if isinstance(own, dict) else None, *(others if isinstance(others, list) else [])]):
        if l is None and not i:
            continue
        where = "license" if not i else f"third_party[{i - 1}]"
        if not isinstance(l, dict) or any(not isinstance(l.get(k), (str, type(None))) for k in ("name", "version", "copyright", "license", "url", "note", "text", "file")):
            yield f"{where} must have texts"
            continue
        if i and not (l.get("name") or "").strip():
            yield f"{where} needs a name"
        if not spdx(l.get("license") or ""):
            yield f"{where}: license is not an SPDX expression"
        if l.get("url") and not l["url"].startswith("https://"):
            yield f"{where}: url must begin with https://"
        if bool((l.get("text") or "").strip()) == bool(l.get("file")):
            yield f"{where} needs either text or file"
        if len((l.get("text") or "").encode()) > 4096:
            yield f"{where}: text has more than 4096 bytes"
        if l.get("file") and not (l["file"].startswith("docs/licenses/") and 0 < files.get(l["file"], 0) <= 1 << 20):
            yield f"{where}: the archive has no {l['file']} of at most 1 MiB"


def archived(sections: list) -> dict:
    try:
        return {f.orig_filename: f.file_size for f in zipfile.ZipFile(io.BytesIO(sections[0])).infolist()} if sections else {}
    except (zipfile.BadZipFile, ValueError, UnicodeDecodeError):
        return {}


def check_archive(sections: list, d: dict):
    if len(sections) > 1:
        yield "more than one soraoto.archive section"
        return
    if bool(d.get("archive")) != bool(sections):
        yield "the archive of the descriptor differs from the section"
    if not sections:
        return
    try:
        z = zipfile.ZipFile(io.BytesIO(sections[0]))
        files = z.infolist()
    except (zipfile.BadZipFile, ValueError, UnicodeDecodeError) as e:
        yield f"not a ZIP: {e}"
        return
    if len(files) > MOST_FILES or sum(f.file_size for f in files) > MOST_BYTES:
        yield f"more than {MOST_FILES} files or 64 MiB"
        return
    if len({f.filename for f in files}) != len(files):
        yield "the same path twice"
    for f in files:
        # `orig_filename` still has what zipfile takes out of a path.
        path = f.orig_filename
        if path.startswith("/") or "\\" in path or "\0" in path or any(p in ("", ".", "..") for p in path.rstrip("/").split("/")):
            yield f"{path!r} is not a path inside the archive"
        elif path.split("/")[0] not in ("ui", "resources", "docs"):
            yield f"{path}: only ui, resources and docs are allowed"
        elif f.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or f.flag_bits & 1:
            yield f"{path}: only stored and deflated files without a password are allowed"
        elif f.file_size > MOST_RATIO * max(1, f.compress_size):
            yield f"{path}: compressed more than {MOST_RATIO} times"
        else:
            try:
                z.read(f)
            except (zipfile.BadZipFile, zlib.error, EOFError) as e:
                yield f"{path}: {e}"


def static_checks(data: bytes, report: Report):
    """Returns (module, dylink info, descriptor), or None when nothing more can be checked."""
    try:
        m = Module(data)
    except (Malformed, IndexError, UnicodeDecodeError) as e:
        report.rule("module", [e])
        return None
    report.rule("module", [])
    sections = {n: [b for k, b in m.customs if k == n] for n in ("dylink.0", "soraoto.plugin.v1", "soraoto.interface", "soraoto.archive")}
    link = {"mem": (0, 0), "table": (0, 0), "needed": []}
    problems = []
    if len(sections["dylink.0"]) != 1:
        problems.append("needs exactly one dylink.0 section (a position-independent module)")
    else:
        try:
            link = dylink(sections["dylink.0"][0])
        except (Malformed, UnicodeDecodeError) as e:
            problems.append(e)
        if link["needed"]:
            problems.append(f"needs other libraries: {link['needed']}")
    ok = report.rule("position-independent", problems)
    ok &= report.rule("imports", check_imports(m))
    ok &= report.rule("exports", check_exports(m))
    ok &= report.rule("no-static-state", check_state(m, link))
    ok &= report.rule("instructions", check_instructions(m))
    descriptor = None
    found = sections["soraoto.plugin.v1"]
    try:
        if len(found) != 1:
            raise Malformed(f"needs exactly one soraoto.plugin.v1 section, found {len(found)}")
        descriptor = cbor_decode(found[0])
        problems = list(check_descriptor(descriptor))
        problems = problems or list(check_services(descriptor))
    except Malformed as e:
        problems = [e]
    described = report.rule("descriptor", problems)
    if described:
        report.rule("archive", check_archive(sections["soraoto.archive"], descriptor))
        report.rule("licenses", check_licenses(descriptor, archived(sections["soraoto.archive"])))
    interface = sections["soraoto.interface"]
    if described and interface:
        report.rule("interface", check_interface(interface[0], descriptor) if len(interface) == 1 else ["more than one soraoto.interface section"])
    return (m, link, descriptor, found[0]) if ok and described else None


# ---------------------------------------------------------------- dynamic rules

OK, INVALID, BAD_STATE, UNSUPPORTED, INCOMPATIBLE = 0, -1, -2, -3, -5
GET_DESCRIPTOR, CONFIGURE, GET_ACTIVE_CONFIG, GET_SNAPSHOT, SET_VALUES, LOAD_PRESET, GET_PROGRAM, LOAD_PROGRAM = 1, 2, 3, 4, 9, 10, 20, 21
GET_STATE, SET_STATE, CHECK_STATE, LIST_FILES, GET_FILE, SET_FILE, RUN_COMMAND, UI_EVENTS, UI_OUTPUT = range(36, 45)
OPCODES = [*range(1, 13), 20, 21, 22, *range(27, 45)]
FILL = 0xA5


class Fault(Exception):
    """The plugin broke a rule in a way that ends the current group of checks."""


class Sandbox:
    """One copy of the module in one ordinary memory, with every write checked."""

    def __init__(self, wasmtime, data: bytes, m: Module, link: dict):
        self.w = wasmtime
        # Runs on engines without shared memory: the copy differs in one flag bit only.
        copy = bytearray(data)
        copy[m.shared_flag_at] &= ~2
        config = wasmtime.Config()
        config.wasm_threads = True
        config.wasm_simd = True
        config.epoch_interruption = True
        self.engine = wasmtime.Engine(config)
        self.module = wasmtime.Module(self.engine, bytes(copy))
        self.store = wasmtime.Store(self.engine)
        self.store.set_epoch_deadline(1)
        needed = next(i[2][1][1] for i in m.imports if i[:2] == ("env", "memory"))
        self.memory = wasmtime.Memory(self.store, wasmtime.MemoryType(wasmtime.Limits(max(needed, 32), 65536)))
        size, align = link["mem"]
        self.stack = (64, 2 * PAGE)
        base = 3 * PAGE
        base += -base % (1 << align)
        self.static = (base, base + size)
        self.next = base + size + PAGE
        self.fill(0, self.size())
        self.write(base, bytes(size))
        slots, table_align = link["table"]
        table_base = 1 << table_align
        table = wasmtime.Table(self.store, wasmtime.TableType(wasmtime.ValType.funcref(), wasmtime.Limits(table_base + slots, None)), None)
        i32 = wasmtime.ValType.i32()
        constant = lambda v, mutable=False: wasmtime.Global(self.store, wasmtime.GlobalType(i32, mutable), wasmtime.Val.i32(v))
        given = {"memory": self.memory, "__indirect_function_table": table, "__memory_base": constant(base), "__table_base": constant(table_base), "__stack_pointer": constant(self.stack[1], True)}
        self.host_calls: list[str] = []
        imports = [given[name] if module == "env" else self.host(name) for module, name, _ in m.imports]
        self.exports = wasmtime.Instance(self.store, self.module, imports).exports(self.store)
        if "__wasm_apply_data_relocs" in m.exports:
            self.exports["__wasm_apply_data_relocs"](self.store)
        self.static_bytes = self.read(base, size)

    def host(self, name):
        types = {"i32": self.w.ValType.i32(), "i64": self.w.ValType.i64(), "f64": self.w.ValType.f64()}
        params, results = HOST[name]

        def call(*_):
            self.host_calls.append(name)
            return None if not results else {"asset_open": -8, "asset_size": -8, "asset_read": -8, "host_query": 0, "system_time_ns": -1, "progress_begin": 1}.get(name, UNSUPPORTED)

        return self.w.Func(self.store, self.w.FuncType([types[t] for t in params], [types[t] for t in results]), call)

    def size(self):
        return self.memory.data_len(self.store)

    def read(self, at, n) -> bytes:
        return bytes(self.memory.read(self.store, at, at + n))

    def write(self, at, data):
        self.memory.write(self.store, data, at)

    def fill(self, at, end):
        self.write(at, bytes([FILL]) * (end - at))

    def reserve(self, size, align=64) -> int:
        """A new range with untouched guard bytes on both sides."""
        at = self.next + -self.next % align
        self.next = at + size + 4096
        if self.next > self.size():
            old = self.size()
            self.memory.grow(self.store, (self.next - old) // PAGE + 1)
            self.fill(old, self.size())
        return at

    def call(self, name, *args, writable=()):
        """Calls an export and fails if it wrote outside `writable` and the stack."""
        before, size = self.read(0, self.size()), self.size()
        try:
            result = self.exports["soraoto_plugin_" + name](self.store, *args)
        except (self.w.Trap, self.w.WasmtimeError) as e:
            raise Fault(f"{name} trapped: {str(e).strip().splitlines()[-1].strip()}") from e
        if self.size() != size:
            raise Fault(f"{name} changed the memory size")
        after = self.read(0, size)
        if after != before:
            at = 0
            for start, end in sorted([self.stack, *writable]) + [(size, size)]:
                if after[at:start] != before[at:start]:
                    bad = at + next(i for i, (a, b) in enumerate(zip(before[at:start], after[at:start])) if a != b)
                    where = "static data" if self.static[0] <= bad < self.static[1] else f"address {bad}"
                    raise Fault(f"{name} wrote to {where}, outside its instance, output ranges and stack")
                at = max(at, end)
        return result


def is_other(b: dict) -> bool:
    """An output that a song may route on its own (spec §25.1)."""
    return b["direction"] == "output" and b["role"] == "aux"


def make_config(d: dict, frames=256, rate=48000.0, role="processor", others=False) -> dict:
    offline = "realtime" not in d["process_modes"]
    return {
        "abi": 1,
        "sample_rate": rate,
        "sample_format": "f32",
        "max_frames": frames,
        "process_mode": "offline" if offline else "realtime",
        "io_mode": "offline" if offline else next((m for m in ("advanced", "simple") if m in d["io_modes"]), d["io_modes"][0]),
        "automation_state": "read",
        "host_info": {"id": "soraoto.abi-check", "name": "soraoto ABI check", "vendor": "soraotoDSL", "version": f"1.0.{REVISION}"},
        "host_capabilities": [],
        "role": role,
        "state_bytes": 0,
        "files": [],
        "spare_bytes": 0,
        "control_quantum_samples": 64,
        "active_audio_buses": [{"bus_id": b["id"], "layout": b["supported_layouts"][0], "presentation_latency_samples": 0} for b in d["audio_buses"] if b["default_active"] or b["required"] or (others and is_other(b))],
        "active_event_buses": [{"bus_id": b["id"], "dialect": dialect(b)} for b in d["event_buses"]],
        "data_exchange_queues": [
            {"queue_id": q["id"], "block_size": q["block_size_max"], "block_count": q["block_count_min"], "delivery": q["delivery"], "presentation_sync": q["presentation_sync"]} for q in d["data_exchange_queues"]
        ],
        "capacities": {
            "input_events": 64, "output_events": OUT_EVENTS, "input_parameter_points": 512, "output_parameter_points": OUT_PARAMS, "modulation_buffers": 0,
            "host_requests": 16, "asset_requests": 16, "asset_completions": 0, "data_exchange_packets": 16, "input_blob_bytes": 0, "output_blob_bytes": 4096,
        },
    }


OUT_EVENTS, OUT_PARAMS = 64, 512


def dialect(bus) -> str:
    first = bus["dialects"][0]
    return first if isinstance(first, str) else str(first.get("id", ""))


class Plugin:
    """One plugin instance and its process arena."""

    def __init__(self, box: Sandbox, d: dict, config: dict | None = None):
        self.box, self.d = box, d
        self.config = config or make_config(d)
        self.bytes = cbor_encode(self.config)
        self.frames = self.config["max_frames"]
        self.request = box.reserve(1 << 16)
        self.response = box.reserve(MAX_RESPONSE)
        self.size, align = self.layout(self.bytes)
        self.inst = box.reserve(self.size, align)
        box.write(self.inst, bytes(self.size))
        self.own = (self.inst, self.inst + self.size)
        self.put(self.bytes)
        status = box.call("create", self.inst, self.request, len(self.bytes), writable=[self.own])
        if status != OK:
            raise Fault(f"create returned {status}")
        self._arena()

    def put(self, data: bytes):
        self.box.write(self.request, data)

    def layout(self, config: bytes):
        self.put(config)
        out = self.response
        status = self.box.call("layout", self.request, len(config), out, writable=[(out, out + 8)])
        if status != OK:
            raise Fault(f"layout returned {status}")
        size, align = struct.unpack("<II", self.box.read(out, 8))
        if not size or size > 1 << 30 or align not in (16, 32, 64):
            raise Fault(f"layout returned size {size}, align {align}")
        return size, align

    def step(self, name, *args):
        return self.box.call(name, self.inst, *args, writable=[self.own])

    def control(self, opcode, request: bytes, capacity: int | None = None):
        """Returns (status, response bytes). `capacity` None is a size query or a mutation."""
        self.put(request)
        box, out = self.box, self.response if capacity is not None else 0
        ranges = [self.own] + ([(out, out + capacity)] if capacity else [])
        status = box.call("control", self.inst, opcode, self.request if request else 0, len(request), out, capacity or 0, writable=ranges)
        return status, box.read(out, min(status, capacity)) if capacity and status > 0 else b""

    def query(self, opcode, request=None) -> bytes:
        need, _ = self.control(opcode, cbor_encode(request))
        if need <= 0 or need > MAX_RESPONSE:
            raise Fault(f"control {opcode}: size query returned {need}")
        got, data = self.control(opcode, cbor_encode(request), need)
        if got != need:
            raise Fault(f"control {opcode}: returned {got} after asking for {need} bytes")
        return data

    def expect(self, what, got, wanted):
        if got != wanted:
            raise Fault(f"{what} returned {got}, expected {wanted}")

    def run_to_processing(self):
        self.expect("CONFIGURE", self.control(CONFIGURE, self.bytes)[0], OK)
        self.expect("activate", self.step("activate"), OK)
        self.expect("start_processing", self.step("start_processing"), OK)

    # -- process arena

    def _arena(self):
        box, n = self.box, self.frames
        active = {b["bus_id"]: channels(b["layout"]) for b in self.config["active_audio_buses"]}
        by_id = {b["id"]: b for b in self.d["audio_buses"]}
        self.block = box.reserve(176)
        self.audio = {}
        self.arrays = {}
        for direction in ("input", "output"):
            buses = [(i, c) for i, c in active.items() if by_id[i]["direction"] == direction]
            at = box.reserve(max(1, len(buses)) * 32)
            for k, (bus, count) in enumerate(buses):
                table, data = box.reserve(count * 4), [box.reserve(n * 4) for _ in range(count)]
                box.write(table, struct.pack(f"<{count}I", *data))
                box.write(at + k * 32, struct.pack("<IIIIQQ", bus, count, table, 0, 0, 0))
                self.audio[bus] = (direction, data)
            self.arrays[direction] = (at, len(buses))
        reserve = lambda name, size: self.arrays.__setitem__(name, box.reserve(size))
        reserve("events", 64 * 64), reserve("points", 512 * 24), reserve("context", 192)
        reserve("out_events", OUT_EVENTS * 64), reserve("out_params", OUT_PARAMS * 24), reserve("out_blob", 4096)
        reserve("assets", 16 * 32), reserve("host", 16 * 32), reserve("packets", 16 * 32)
        self.position = 0

    def process(self, frames, events=(), points=(), signal=None) -> dict:
        """Runs one block. `signal(bus, channel, sample)` gives the input. Returns the output samples by (bus, channel)."""
        box, a = self.box, self.arrays
        writable = [self.own, (self.block, self.block + 176), (a["output"][0], a["output"][0] + 32 * a["output"][1])]
        for bus, (direction, data) in self.audio.items():
            for c, at in enumerate(data):
                if direction == "input":
                    samples = [signal(bus, c, self.position + i) if signal else 0.0 for i in range(frames)]
                    box.write(at, struct.pack(f"<{frames}f", *samples))
                else:
                    box.fill(at, at + 4 * self.frames)
                    writable.append((at, at + 4 * frames))
        for key, size in (("out_events", OUT_EVENTS * 64), ("out_params", OUT_PARAMS * 24), ("out_blob", 4096), ("assets", 512), ("host", 512), ("packets", 512)):
            writable.append((a[key], a[key] + size))
        box.write(a["events"], b"".join(events))
        box.write(a["points"], b"".join(struct.pack("<IIdQ", i, offset, value, 0) for offset, i, value in sorted(points)))
        beats = self.position / self.config["sample_rate"] * 2
        context = struct.pack("<IIQqqddddd", 192, 0b1011, 1, self.position, self.position, beats, 0.0, 120.0, 0.0, 0.0)
        box.write(a["context"], context.ljust(192, b"\0"))
        fields = [176, ABI_NUMBER, frames, 0, *a["input"], *a["output"], a["events"], len(events), a["out_events"], OUT_EVENTS, 0, 0]
        fields += [a["points"], len(points), a["out_params"], OUT_PARAMS, 0, 0, 0, 0, a["context"], 0, 0, 0, a["out_blob"], 4096, 0, 0]
        fields += [a["assets"], 16, 0, 0, 0, a["host"], 16, 0, 0, 0, a["packets"], 16, 0, 0]
        box.write(self.block, struct.pack("<44I", *fields))
        box.host_calls.clear()
        self.expect("process", box.call("process", self.inst, self.block, writable=writable), OK)
        if box.host_calls:
            raise Fault(f"process called the Host function {box.host_calls[0]}")
        out = struct.unpack("<44I", box.read(self.block, 176))
        for name, index, limit in (("output_events", 12, OUT_EVENTS), ("output_params", 18, OUT_PARAMS), ("output_blob", 28, 4096), ("asset_requests", 32, 16), ("host_requests", 37, 16), ("data_exchange_packets", 42, 16)):
            if out[index] > limit:
                raise Fault(f"process returned {out[index]} {name}, capacity {limit}")
        self.position += frames
        result = {}
        for bus, (direction, data) in self.audio.items():
            if direction == "output":
                for c, at in enumerate(data):
                    raw = box.read(at, frames * 4)
                    if any(not math.isfinite(v) for v in struct.unpack(f"<{frames}f", raw)):
                        raise Fault(f"output bus {bus} channel {c} has NaN or infinity")
                    result[bus, c] = raw
        return result


def note(kind, ident, offset, pitch=60.0, velocity=0.8, bus=1, unit=0, channel=0):
    return struct.pack("<HHIIIQdfIHHII12x", kind, 0, 64, bus, offset, ident, pitch, velocity, unit, channel, 0, 0, 0)


def signal(seed):
    return lambda bus, c, n: 0.4 * math.sin((n + seed) * (0.031 + 0.007 * c + 0.003 * (bus % 7))) if (n // 700) % 3 else 0.0


def automatable(d):
    return [p for p in d["parameters"] if not p["read_only"] and p["type"] != "string" and p["automation"] == "sample_accurate"]


def performance(d: dict, seed: int, blocks=24):
    """A repeatable list of blocks: varying lengths, notes and automation."""
    bus = next((b for b in d["event_buses"] if b["direction"] == "input" and dialect(b) in ("soraoto-note-v1", "soraoto-vocal-v1")), None)
    moving = automatable(d)[:12]
    for n in range(blocks):
        frames = (128, 1, 256, 77, 128)[n % 5]
        events = []
        if bus:
            tone = lambda kind, ident, offset, pitch: note(kind, ident, offset, pitch, 0.7, bus["id"], bus["unit_id"])
            pitch = 48.0 + (seed * 5 + n) % 24
            if n % 5 == 0:
                events = [tone(1, 100 + n, 0, pitch), tone(1, 101 + n, 60, pitch + 7)]
            elif n % 5 == 4:
                events = [tone(2, 96 + n, 10, pitch - 4), tone(2, 97 + n, 100, pitch + 3)]
        points = [(min(frames - 1, 40 * (k % 3)), p["id"], ((seed + n * 3 + k * 5) % 11) / 10) for k, p in enumerate(moving) if (n + k) % 4 == 0]
        yield frames, events, points


def render(plugins, seeds, d):
    """Processes the performances block by block, one plugin after the other."""
    outputs = [[] for _ in plugins]
    for blocks in zip(*(performance(d, s) for s in seeds)):
        for plugin, seed, out, (frames, events, points) in zip(plugins, seeds, outputs, blocks):
            out.append(plugin.process(frames, events, points, signal(seed)))
    return outputs


def snapshot(plugin) -> dict:
    values = cbor_decode(plugin.query(GET_SNAPSHOT))
    if not isinstance(values, dict) or not isinstance(values.get("values"), list):
        raise Fault("the parameter snapshot is not a ParameterSnapshotV1")
    try:
        return {v["parameter_id"]: v["value"].get("normalized", v["value"].get("value")) for v in values["values"]}
    except (KeyError, TypeError) as e:
        raise Fault(f"malformed snapshot entry: {e}") from e


def update(values: dict) -> bytes:
    return cbor_encode({"values": [{"parameter_id": i, "value": {"kind": "numeric", "normalized": v}} for i, v in values.items()]})


def group_version(box, d, section):
    version = box.call("abi_version")
    if version != ABI_NUMBER:
        yield f"abi_version returned 0x{version & 0xFFFFFFFF:08x}"


def group_layout(box, d, section):
    p = Plugin(box, d)
    if p.layout(p.bytes) != p.layout(p.bytes):
        yield "layout differs between two calls"
    for what, bad in (("an empty request", b""), ("null", b"\xf6"), ("truncated bytes", p.bytes[:-3]), ("missing fields", cbor_encode({"abi": 1}))):
        p.put(bad)
        status = box.call("layout", p.request, len(bad), p.response, writable=[(p.response, p.response + 8)])
        if status >= 0:
            yield f"layout accepted {what} as configuration"


def group_lifecycle(box, d, section):
    p = Plugin(box, d)
    null = b"\xf6"
    p.expect("activate before CONFIGURE", p.step("activate"), BAD_STATE)
    p.expect("start_processing before CONFIGURE", p.step("start_processing"), BAD_STATE)
    p.expect("process before start_processing", p.step("process", p.block), BAD_STATE)
    p.expect("GET_ACTIVE_CONFIG before CONFIGURE", p.control(GET_ACTIVE_CONFIG, null)[0], BAD_STATE)
    p.expect("SET_PARAMETER_VALUES before CONFIGURE", p.control(SET_VALUES, update({}))[0], BAD_STATE)
    p.run_to_processing()
    p.expect("activate while processing", p.step("activate"), BAD_STATE)
    p.expect("control while processing", p.control(GET_DESCRIPTOR, null)[0], BAD_STATE)
    p.process(0)
    p.process(64)
    p.step("stop_processing")
    p.expect("process after stop_processing", p.step("process", p.block), BAD_STATE)
    p.step("reset")
    p.expect("restart", p.step("start_processing"), OK)
    p.step("stop_processing")
    p.step("deactivate")
    p.expect("start_processing after deactivate", p.step("start_processing"), BAD_STATE)
    p.step("destroy")
    box.write(p.inst, bytes(p.size))
    p.put(p.bytes)
    p.expect("create after destroy", box.call("create", p.inst, p.request, len(p.bytes), writable=[p.own]), OK)
    p.run_to_processing()
    return ()


def group_control(box, d, section):
    p = Plugin(box, d)
    if p.query(GET_DESCRIPTOR) != section:
        yield "GET_DESCRIPTOR differs from the soraoto.plugin.v1 section"
    p.expect("CONFIGURE", p.control(CONFIGURE, p.bytes)[0], OK)
    if p.query(GET_ACTIVE_CONFIG) != p.bytes:
        yield "GET_ACTIVE_CONFIG differs from the CONFIGURE request"
    for opcode in (GET_DESCRIPTOR, GET_ACTIVE_CONFIG, GET_SNAPSHOT):
        need = p.control(opcode, b"\xf6")[0]
        small = max(1, need // 2)
        box.fill(p.response, p.response + small)
        status, _ = p.control(opcode, b"\xf6", small)
        if need > small and (status != need or box.read(p.response, small) != bytes([FILL]) * small):
            yield f"control {opcode}: a short buffer must return {need} and stay untouched, returned {status}"
    for opcode in OPCODES:
        for what, bad in (("truncated CBOR", b"\xa1\x61"), ("trailing bytes", b"\xf6\xf6"), ("an unknown field", cbor_encode({"zz": 1}))):
            status = p.control(opcode, bad)[0]
            if status >= 0:
                yield f"control {opcode} accepted {what}"
                break
    status = p.control(999, b"\xf6")[0]
    if status >= 0:
        yield "an unknown opcode was accepted"
    bigger = make_config(d, 4096, 192000.0)
    if p.layout(cbor_encode(bigger))[0] > p.size:
        before = p.query(GET_ACTIVE_CONFIG)
        p.expect("CONFIGURE beyond the created capacity", p.control(CONFIGURE, cbor_encode(bigger))[0], INCOMPATIBLE)
        if p.query(GET_ACTIVE_CONFIG) != before:
            yield "a refused CONFIGURE changed the active configuration"


def default_normalized(p):
    low, high, value = p["min"], p["max"], p["default"]
    if p["type"] == "bool":
        return float(value)
    if p["type"] == "enum":
        low, high, value = 0, len(p["enum_values"]) - 1, p["enum_values"].index(value) if isinstance(value, str) else value
    if high == low:
        return 0.0
    if p["type"] == "float" and p["scale"]["kind"] == "log":
        return math.log(value / low) / math.log(high / low)
    linear = (value - low) / (high - low)
    if p["type"] == "float" and p["scale"]["kind"] == "power":
        return linear ** (1 / p["scale"]["exponent"])
    return linear if p["scale"]["kind"] != "piecewise" else None


def group_parameters(box, d, section):
    p = Plugin(box, d)
    p.expect("CONFIGURE", p.control(CONFIGURE, p.bytes)[0], OK)
    writable = {q["id"]: q for q in d["parameters"] if not q["read_only"]}
    first = snapshot(p)
    if set(first) != set(writable):
        yield "the snapshot must list every writable parameter exactly once"
        return
    for i, q in writable.items():
        wanted = default_normalized(q) if q["type"] != "string" else None
        if wanted is not None and not (isinstance(first[i], float) and math.isclose(first[i], wanted, abs_tol=1e-5)):
            yield f"parameter {q['path']}: initial value {first[i]}, default {wanted}"
    numeric = [i for i, q in writable.items() if q["type"] != "string"]
    if numeric:
        target = dict(zip(numeric[:20], (0.25, 1.0, 0.0, 0.5) * 5))
        p.expect("SET_PARAMETER_VALUES", p.control(SET_VALUES, update(target))[0], OK)
        now = snapshot(p)
        if any(not math.isclose(now[i], v, abs_tol=1e-5) for i, v in target.items()):
            yield "SET_PARAMETER_VALUES did not change the snapshot"
        i = numeric[0]
        unknown = next(n for n in range(1, 1 << 16) if n not in {q["id"] for q in d["parameters"]})
        repeated = cbor_encode({"values": [{"parameter_id": i, "value": {"kind": "numeric", "normalized": 0.5}}] * 2})
        for what, bad in (("an unknown id", update({i: 0.75, unknown: 0.5})), ("a value above 1", update({i: 0.75, numeric[-1]: 1.5})), ("a repeated id", repeated)):
            if p.control(SET_VALUES, bad)[0] != INVALID or snapshot(p) != now:
                yield f"SET_PARAMETER_VALUES with {what} must fail and change nothing"
    for preset in d["factory_presets"]:
        p.expect(f"LOAD_FACTORY_PRESET {preset['id']}", p.control(LOAD_PRESET, cbor_encode({"preset_id": preset["id"]}))[0], OK)
    if d["factory_presets"]:
        p.expect("LOAD_FACTORY_PRESET with an unknown id", p.control(LOAD_PRESET, cbor_encode({"preset_id": 0xFFFFFFFF}))[0], INVALID)
    for programs in d["program_lists"]:
        for program in programs["programs"]:
            key = {"program_list_id": programs["id"], "program_id": program["id"]}
            if cbor_decode(p.query(GET_PROGRAM, key)) != program:
                yield f"GET_PROGRAM_INFO {program['id']} differs from the descriptor"
            p.expect(f"LOAD_PROGRAM {program['id']}", p.control(LOAD_PROGRAM, cbor_encode(key))[0], OK)
    if any(isinstance(v, float) and not 0 <= v <= 1 for v in snapshot(p).values()):
        yield "a preset set a normalized value outside 0..1"


def group_process(box, d, section):
    p = Plugin(box, d)
    p.run_to_processing()
    first = automatable(d)[:1]
    p.process(0, points=[(0, q["id"], 0.5) for q in first])
    if first:
        p.step("stop_processing")
        if not math.isclose(snapshot(p)[first[0]["id"]], 0.5, abs_tol=1e-5):
            yield "a zero-frame block did not apply its parameter point"
        p.step("start_processing")
    for extreme in (0.0, 1.0):
        p.process(128, points=[(0, q["id"], extreme) for q in automatable(d)], signal=signal(1))
        p.process(128, signal=lambda *_: 1.0)
    render([p], [3], d)
    if any(is_other(b) for b in d["audio_buses"]):
        split = Plugin(box, d, make_config(d, others=True))
        split.run_to_processing()
        render([split], [3], d)
    latency, tail = p.step("latency_samples"), p.step("tail_samples")
    if latency < 0:
        yield f"latency_samples returned {latency}"
    if tail < -1:
        yield f"tail_samples returned {tail}"


def group_instances(box, d, section):
    """Two instances taking turns must behave as if each were alone."""

    def started():
        p = Plugin(box, d)
        p.run_to_processing()
        return p

    a, b = render([started(), started()], [1, 2], d)
    if not d["deterministic_dsp"]:
        return
    for name, seed, together in (("first", 1, a), ("second", 2, b)):
        alone = render([started()], [seed], d)[0]
        if alone != together:
            block = next(i for i, (x, y) in enumerate(zip(alone, together)) if x != y)
            yield f"the {name} of two interleaved instances differs from the same instance alone, from block {block}"
    if box.read(box.static[0], len(box.static_bytes)) != box.static_bytes:
        yield "static data changed while processing"


def group_services(box, d, section):
    """States, files, commands and drawings, of an instance for the sound and of one for the screen."""
    null = b"\xf6"
    sounding, editor = Plugin(box, d), Plugin(box, d, make_config(d, role="editor"))
    for p in (sounding, editor):
        p.expect("CONFIGURE", p.control(CONFIGURE, p.bytes)[0], OK)
    editor.expect("activate of an editor", editor.step("activate"), BAD_STATE)
    targets, commands, canvases = d.get("state_targets") or [], d.get("commands") or [], d.get("canvases") or []
    request = lambda target, state: b"\xa2" + cbor_encode("state") + state + cbor_encode("target") + cbor_encode(target)
    state_of = lambda target: editor.query(GET_STATE, {"target": target})[7:]
    for target in ("song", "user"):
        ask = cbor_encode({"target": target})
        if target not in targets:
            editor.expect(f"GET_STATE {target}, which the descriptor does not have,", editor.control(GET_STATE, ask)[0], UNSUPPORTED)
            continue
        if target == "user":
            sounding.expect("GET_STATE user of an instance that sounds", sounding.control(GET_STATE, ask)[0], BAD_STATE)
        others = {t: state_of(t) for t in targets if t != target}
        first = state_of(target)
        if not isinstance(cbor_decode(first), dict):
            yield f"the state of {target} is not a map"
            continue
        editor.expect(f"SET_STATE {target} with its own state", editor.control(SET_STATE, request(target, first))[0], OK)
        if state_of(target) != first:
            yield f"the state of {target} changes when it is set to itself"
        unknown = request(target, cbor_encode({"zz unknown": 1}))
        need = editor.control(CHECK_STATE, unknown)[0]
        problems = cbor_decode(editor.control(CHECK_STATE, unknown, need)[1]) if 0 < need <= MAX_RESPONSE else {}
        if not isinstance(problems, dict) or not problems.get("problems") or not all(isinstance(q, dict) and set(q) == {"path", "message"} for q in problems["problems"]):
            yield f"CHECK_STATE {target} does not report an unknown key"
        for what, bad in (("an unknown key", unknown), ("a list", request(target, b"\x80")), ("33 levels", request(target, b"\xa1\x61a" + b"\x81" * 32 + b"\1"))):
            if editor.control(SET_STATE, bad)[0] != INVALID or state_of(target) != first:
                yield f"SET_STATE {target} with {what} must fail and change nothing"
        if any(state_of(t) != s for t, s in others.items()):
            yield f"SET_STATE {target} changed the other state"
    own_files = any(isinstance(f, dict) and f.get("type") == "file" for f in ((d.get("state_schema") or {}).get("song") or []))
    if own_files:
        listed = cbor_decode(editor.query(LIST_FILES))
        for f in listed["files"]:
            # A file of the user is only named.
            if "slot" in f:
                continue
            part = cbor_decode(editor.query(GET_FILE, {"name": f["name"], "offset": 0, "length": 1000}))
            if len(part["data"]) != min(1000, f["size"]):
                yield f"GET_FILE {f['name']}: {len(part['data'])} bytes of {f['size']}"
        editor.expect("GET_FILE of an unknown file", editor.control(GET_FILE, cbor_encode({"name": "zz", "offset": 0, "length": 1}))[0], INVALID)
    writable = [s["id"] for s in d.get("file_slots") or [] if s.get("writable")]
    if writable:
        event = {"canvas": None, "kind": "files", "time_ms": 0.0, "files": []}
        editor.expect("UI_EVENTS files", editor.control(UI_EVENTS, cbor_encode({"events": [event]}))[0], OK)
        editor.expect("GET_FILE of a file that it does not write", editor.control(GET_FILE, cbor_encode({"name": "zz", "offset": 0, "length": 1, "slot": writable[0]}))[0], INVALID)
    if commands:
        # What a command does is not known here, so none is run.
        call = lambda ident, arguments: cbor_encode({"id": ident, "arguments": arguments})
        sounding.expect("RUN_COMMAND of an instance that sounds", sounding.control(RUN_COMMAND, call(commands[0]["id"], []))[0], BAD_STATE)
        editor.expect("RUN_COMMAND with an unknown id", editor.control(RUN_COMMAND, call("zz unknown", []))[0], INVALID)
        for c in commands:
            editor.expect(f"RUN_COMMAND {c['id']} with one argument too many", editor.control(RUN_COMMAND, call(c["id"], [None] * (len(c["parameters"]) + 1)))[0], INVALID)
    else:
        editor.expect("RUN_COMMAND without commands", editor.control(RUN_COMMAND, cbor_encode({"id": "zz", "arguments": []}))[0], UNSUPPORTED)
    for c in canvases:
        event = {"kind": "open", "canvas": c["id"], "time_ms": 0.0, "width": 320.0, "height": 160.0, "scale": 2.0, "theme": {"accent": 0x336699FF}, "language": "en", "knob_mode": "linear"}
        editor.expect(f"UI_EVENTS open of {c['id']}", editor.control(UI_EVENTS, cbor_encode({"events": [event]}))[0], OK)
        drawn = cbor_decode(editor.query(UI_OUTPUT))
        if not any(x.get("canvas") == c["id"] for x in drawn.get("drawings", [])):
            yield f"canvas {c['id']}: nothing is drawn when it opens"


GROUPS = {"abi-version": group_version, "layout": group_layout, "lifecycle": group_lifecycle, "control": group_control, "parameters": group_parameters, "process": group_process, "instances": group_instances, "services": group_services}


def dynamic_checks(wasmtime, data: bytes, parsed, report: Report, seconds: float):
    import threading

    m, link, descriptor, section = parsed
    for name, group in GROUPS.items():
        problems = []
        timer = None
        try:
            box = Sandbox(wasmtime, data, m, link)
            # Ends a plugin that never returns.
            timer = threading.Timer(seconds, box.engine.increment_epoch)
            timer.daemon = True
            timer.start()
            for problem in group(box, descriptor, section):
                problems.append(problem)
        except (Fault, Malformed) as e:
            problems.append(e)
        except (wasmtime.Trap, wasmtime.WasmtimeError) as e:
            problems.append(f"the module cannot be instantiated: {str(e).strip().splitlines()[0]}")
        finally:
            if timer:
                timer.cancel()
        report.rule(name, problems)


# ---------------------------------------------------------------- packages

MOST_CODE = 256 << 20


def open_package(data: bytes) -> tuple[bytes, set[str]]:
    """The module and the paths of a .soraotoplug. Raises Malformed."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        files = z.infolist()
        if len(files) > MOST_FILES:
            raise Malformed(f"more than {MOST_FILES} files")
        paths = {f.filename for f in files}
        if len(paths) != len(files):
            raise Malformed("the same path twice")
        for f in files:
            path = f.orig_filename
            if "\\" in path or "\0" in path or any(p in ("", ".", "..") for p in path.rstrip("/").split("/")):
                raise Malformed(f"{path!r} is not a path inside the package")
            if path != "plugin.wasm" and path.split("/")[0] not in ("resources", "renderer"):
                raise Malformed(f"{path}: only plugin.wasm, resources and renderer are allowed")
        if "plugin.wasm" not in paths:
            raise Malformed("there is no plugin.wasm")
        if z.getinfo("plugin.wasm").file_size > MOST_CODE:
            raise Malformed("plugin.wasm is too large")
        if broken := z.testzip():
            raise Malformed(f"{broken} is broken")
        return z.read("plugin.wasm"), {p for p in paths if not p.endswith("/")}
    except (zipfile.BadZipFile, zlib.error, NotImplementedError, RuntimeError, EOFError, ValueError) as e:
        raise Malformed(f"not a package: {e}") from e


def check_package(paths: set[str], d: dict):
    """The descriptor and the files must agree about the renderer. A bare module has no files."""
    main = "renderer/main.js" in paths
    if d.get("renderer") and not main:
        yield "the plugin needs a package with renderer/main.js"
    if not d.get("renderer") and any(p.startswith("renderer/") for p in paths):
        yield "the package has a renderer that the descriptor does not name"


# ---------------------------------------------------------------- command line


def check(data: bytes, static_only=False, seconds=120.0) -> tuple[Report, str]:
    """Returns the report and "pass", "fail" or "incomplete"."""
    report, paths = Report(), set()
    if data[:4] == b"PK\3\4":
        try:
            data, paths = open_package(data)
        except Malformed as e:
            report.rule("package", [e])
            return report, "fail"
    parsed = static_checks(data, report)
    if parsed:
        report.rule("package", check_package(paths, parsed[2]))
    if not static_only and parsed:
        try:
            import wasmtime
        except ImportError:
            return report, "fail" if report.failures else "incomplete"
        dynamic_checks(wasmtime, data, parsed, report, seconds)
    return report, "fail" if report.failures else "pass"


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("modules", nargs="+", metavar="plugin.wasm or plugin.soraotoplug")
    parser.add_argument("--static-only", action="store_true", help="skip the checks that run the plugin")
    parser.add_argument("--json", metavar="FILE", help="write the results as JSON")
    parser.add_argument("--timeout", type=float, default=120.0, metavar="SECONDS", help="limit for each group of dynamic checks")
    parser.add_argument("--version", action="version", version=f"soraoto ABI check, ABI {ABI}, revision {REVISION}")
    options = parser.parse_args(argv)
    results = []
    for path in options.modules:
        try:
            with open(path, "rb") as f:
                data = f.read()
        except OSError as e:
            print(f"{path}: {e.strerror}", file=sys.stderr)
            return 2
        report, verdict = check(data, options.static_only, options.timeout)
        results.append({"module": path, "result": verdict, "passed": report.passed, "failures": report.failures})
        print(f"{path}: {verdict.upper()} (ABI {ABI}, checker revision {REVISION}{', static only' if options.static_only else ''})")
        for name in report.passed:
            print(f"  pass  {name}")
        for failure in report.failures:
            for problem in failure["problems"]:
                print(f"  FAIL  {failure['rule']}: {problem}")
        if verdict == "incomplete":
            print("  The dynamic checks did not run: pip install wasmtime, or pass --static-only.")
    if options.json:
        with open(options.json, "w", encoding="utf-8") as f:
            json.dump({"abi": ABI, "revision": REVISION, "static_only": options.static_only, "results": results}, f, indent=2)
    verdicts = {r["result"] for r in results}
    return 1 if "fail" in verdicts else 2 if "incomplete" in verdicts else 0


if __name__ == "__main__":
    sys.exit(main())
