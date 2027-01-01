// Proves that soraoto-abi-check.ts accepts conforming plugins and detects each violation.
//
// Usage: node soraoto-abi-check.test.ts [directory with the modules that engine/build.ts makes]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import * as abi from "./soraoto-abi-check.ts";

const SCRIPT = fileURLToPath(new URL("soraoto-abi-check.ts", import.meta.url));
const MODULES = path.resolve(process.argv[2] ?? path.join(path.dirname(SCRIPT), "..", "..", "build", "engine"));
const load = (name: string) => readFileSync(path.join(MODULES, name));

const join = (...parts: (Uint8Array | number[])[]) => Buffer.concat(parts.map((p) => Uint8Array.from(p)));
function leb(n: number): Buffer {
  const out: number[] = [];
  for (; n > 127; n >>>= 7) out.push((n & 127) | 128);
  return Buffer.from([...out, n]);
}
const named = (name: string, body: Uint8Array | number[] = []) => join(leb(Buffer.byteLength(name)), Buffer.from(name), body);

/** A module as an editable list of sections. */
class Sections {
  items: { kind: number; body: Buffer }[] = [];
  constructor(data: Buffer) {
    const r = new abi.Bytes(data, 8);
    while (!r.done()) this.items.push({ kind: r.byte(), body: r.take(r.u()) });
  }
  get(kind: number) {
    return this.items.find((s) => s.kind === kind)!;
  }
  custom(name: string) {
    const prefix = named(name);
    return this.items.find((s) => s.kind === 0 && s.body.subarray(0, prefix.length).equals(prefix))!;
  }
  addCustom(name: string, body: Uint8Array) {
    this.items.push({ kind: 0, body: named(name, body) });
  }
  setCustom(name: string, body: Uint8Array) {
    this.custom(name).body = named(name, body);
  }
  remove(name: string) {
    this.items.splice(this.items.indexOf(this.custom(name)), 1);
  }
  repeat(name: string) {
    this.items.push({ ...this.custom(name) });
  }
  /** Adds one entry to a section that is a vector, creating the section in its place if needed. */
  append(kind: number, entry: Uint8Array | number[]) {
    let section = this.get(kind);
    if (!section) {
      const order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 10, 11];
      section = { kind, body: Buffer.from([0]) };
      this.items.splice(this.items.findIndex((s) => s.kind && order.indexOf(s.kind) > order.indexOf(kind)), 0, section);
    }
    const r = new abi.Bytes(section.body), count = r.u();
    section.body = join(leb(count + 1), section.body.subarray(r.pos), entry);
  }
  /** Adds a function of type 0 with the given instructions. */
  addFunction(body: number[]) {
    const code = [0, ...body, 0x0b];
    this.append(3, [0]);
    this.append(10, join(leb(code.length), code));
  }
  bytes() {
    return join(Buffer.from("\0asm\x01\0\0\0", "latin1"), ...this.items.flatMap((s) => [[s.kind], leb(s.body.length), s.body]));
  }
}

const edited = (data: Buffer, edit: (s: Sections) => void) => {
  const s = new Sections(data);
  edit(s);
  return s.bytes();
};
const replaced = (data: Buffer, from: Uint8Array | string, to: Uint8Array | string) => {
  const at = data.indexOf(from), size = Buffer.byteLength(from as string);
  assert.ok(at >= 0, `${from} is in the module`);
  assert.equal(data.indexOf(from, at + 1), -1, `${from} is in the module once`);
  return join(data.subarray(0, at), Buffer.from(to as string), data.subarray(at + size));
};

/** A ZIP of files. Method 8 compresses them; any other number is only written down. */
function zip(files: [path: string, body: string | Uint8Array][], method = 0): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of files) {
    const body = Buffer.from(content as string), packed = method === 8 ? deflateRawSync(body) : body, path = Buffer.from(name), head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2);
    head.writeUInt16LE(method, 4);
    head.writeUInt32LE(crc32(body), 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt16LE(path.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    parts.push(Buffer.from("PK\x03\x04"), head, path, packed);
    list.push(Buffer.from("PK\x01\x02\x14\0"), head, place, path);
    at += 30 + path.length + packed.length;
  }
  const end = Buffer.alloc(18), size = list.reduce((n, b) => n + b.length, 0);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(size, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, ...list, Buffer.from("PK\x05\x06"), end]);
}

async function failures(data: Buffer, options: abi.Options = { staticOnly: true }): Promise<Record<string, string>> {
  return Object.fromEntries((await abi.check(data, options)).failures.map((f) => [f.rule, f.problems.join(" | ")]));
}
async function expect(rule: string, text: string, data: Buffer, options?: abi.Options) {
  const found = await failures(data, options);
  assert.ok(found[rule]?.includes(text), `${rule} must report "${text}", but found ${JSON.stringify(found)}`);
}

const tone = load("tone.wasm");
const PLUGIN = "soraoto.plugin.v1", ARCHIVE = "soraoto.archive", INTERFACE = "soraoto.interface";
const descriptorOf = (data: Buffer) => abi.cborDecode(new abi.Module(data).sections(PLUGIN)[0]);
/** The module with a changed descriptor. */
const described = (change: (d: any) => void = () => {}, data = tone) => edited(data, (s) => {
  const d = descriptorOf(data);
  change(d);
  s.setCustom(PLUGIN, abi.cborEncode(d));
});
const real = (v: number) => new abi.Real(v);

describe("static checks", () => {
  test("rebuilding changes nothing", async () => {
    assert.deepEqual(edited(tone, () => {}), tone);
    assert.deepEqual(described(), tone);
    assert.deepEqual(await failures(tone), {});
  });

  test("CBOR keeps integers and floating-point numbers apart", () => {
    for (const [value, hex] of [[0, "00"], [23, "17"], [24, "1818"], [256, "190100"], [65536, "1a00010000"], [2 ** 32, "1b0000000100000000"], [2n ** 64n - 1n, "1bffffffffffffffff"], [-1, "20"], [-25, "3818"], [-(2n ** 64n), "3bffffffffffffffff"], [real(1), "fb3ff0000000000000"], [null, "f6"], [false, "f4"], [true, "f5"], ["あ", "63e38182"], [[1, [2]], "82018102"]] as const) {
      assert.equal(abi.cborEncode(value).toString("hex"), hex);
      assert.deepEqual(abi.cborDecode(Buffer.from(hex, "hex")), value);
    }
    assert.equal(abi.cborEncode({ b: 1, aa: 2, a: 3 }).toString("hex"), "a361610362616102616201");
    for (const [text, hex] of [["canonical", "1801"], ["canonical", "fb8000000000000000"], ["tag", "c000"], ["tag", "9fff"], ["UTF-8", "61ff"], ["NFC", "6365cc81"], ["repeated", "a2616101616102"], ["not text", "a10101"], ["after the CBOR", "0000"], ["unexpected end", "1b00"], ["unexpected end", "9bffffffffffffffff"], ["levels", "81".repeat(1e5) + "00"]]) assert.throws(() => abi.cborDecode(Buffer.from(hex, "hex")), (e: Error) => e instanceof abi.Malformed && e.message.includes(text), `${text}: ${hex.slice(0, 20)}`);
  });

  test("module format", async () => {
    await expect("module", "not a core", Buffer.from("\0asm\x0d\0\x01\0", "latin1"));
    await expect("module", "unexpected end", tone.subarray(0, -5));
  });

  test("position independence", async () => {
    await expect("position-independent", "exactly one", edited(tone, (s) => s.remove("dylink.0")));
    await expect("position-independent", "exactly one", edited(tone, (s) => s.repeat("dylink.0")));
    const library = join([1], named("libx"));
    await expect("position-independent", "libx", edited(tone, (s) => s.setCustom("dylink.0", join([2], leb(library.length), library))));
  });

  test("imports", async () => {
    const at = new abi.Module(tone).sharedFlagAt, host = (name: string, type: number) => named("soraoto_host_v1", named(name, join([0], leb(type))));
    await expect("imports", "shared memory32", join(tone.subarray(0, at), [1], tone.subarray(at + 1)));
    await expect("imports", "GOT.mem.x is not allowed", edited(tone, (s) => s.append(2, named("GOT.mem", named("x", [3, 0x7f, 1])))));
    await expect("imports", "env.puts is not allowed", edited(tone, (s) => s.append(2, named("env", named("puts", [0, 0])))));
    await expect("imports", "is not a Host function", edited(tone, (s) => s.append(2, host("open_file", 0))));
    await expect("imports", "wrong signature", edited(tone, (s) => s.append(2, host("system_time_ns", 0))));
    await expect("imports", "wrong type", replaced(tone, named("__memory_base", [3, 0x7f, 0]), named("__memory_base", [3, 0x7e, 0])));
    await expect("imports", "env.memory is not imported", replaced(tone, named("env", named("memory")), named("env", named("memorx"))));
  });

  test("exports", async () => {
    const { exports } = new abi.Module(tone), index = (name: string) => join([0], leb(exports.get(`soraoto_plugin_${name}`)!.index));
    await expect("exports", "soraoto_plugin_reset is missing", replaced(tone, named("soraoto_plugin_reset", index("reset")), named("soraoto_plugin_resex", index("reset"))));
    await expect("exports", "has signature", edited(tone, (s) => { s.get(7).body = replaced(s.get(7).body, named("soraoto_plugin_reset", index("reset")), named("soraoto_plugin_reset", index("process"))); }));
    await expect("exports", "memory is exported", edited(tone, (s) => s.append(7, named("memory", [2, 0]))));
  });

  test("static state", async () => {
    const { size, align } = abi.dylink(new abi.Module(tone).sections("dylink.0")[0]), info = join(leb(size + 64), leb(align), [0, 0]);
    await expect("no-static-state", ".bss", edited(tone, (s) => s.setCustom("dylink.0", join([1], leb(info.length), info))));
    await expect("no-static-state", "defines a memory", edited(tone, (s) => s.append(5, [0, 1])));
    await expect("no-static-state", "mutable globals", edited(tone, (s) => { for (let i = 0; i < 2; i++) s.append(6, [0x7f, 1, 0x41, 0, 0x0b]); }));
  });

  test("instructions", async () => {
    const zero = [0xfd, 0x0c, ...Array(16).fill(0)];
    for (const [rule, text, body] of [
      ["instructions", "memory.grow", [0x41, 0, 0x40, 0, 0x1a]],
      ["instructions", "relaxed-simd", [...zero, ...zero, 0xfd, 0x80, 2, 0x1a]],
      ["instructions", "atomic.wait", [0x41, 0, 0x41, 0, 0x42, 0, 0xfe, 1, 2, 0, 0x1a]],
      ["module", "tail call", [0x12, 0]],
      ["module", "GC", [0xfb, 0, 0]],
    ] as [string, string, number[]][]) await expect(rule, text, edited(tone, (s) => s.addFunction(body)));
    await expect("instructions", "no simd128", edited(tone, (s) => {
      const count = new abi.Bytes(s.get(10).body).u();
      s.get(10).body = join(leb(count), ...Array(count).fill([3, 0, 0, 0x0b]));
    }));
  });

  test("descriptor", async (t) => {
    await expect("descriptor", "exactly one", edited(tone, (s) => s.remove(PLUGIN)));
    await expect("descriptor", "exactly one", edited(tone, (s) => s.repeat(PLUGIN)));
    await expect("descriptor", "short float", edited(tone, (s) => s.setCustom(PLUGIN, Buffer.from("a16161f90000", "hex"))));
    await expect("descriptor", "canonical", edited(tone, (s) => s.setCustom(PLUGIN, Buffer.from("a2616201616101", "hex"))));
    for (const [text, change] of [
      ["abi_major", (d) => (d.abi_major = 2)],
      ["reverse-DNS", (d) => (d.id = "tone")],
      ["SemVer", (d) => (d.version = "1.0")],
      ["routing_hints", (d) => delete d.routing_hints],
      ["kinds", (d) => (d.kinds = [])],
      ["shared-memory", (d) => (d.required_wasm_features = ["simd128"])],
      ["max_instances", (d) => (d.max_instances = 0)],
      ["repeated 1", (d) => (d.parameters[1].id = 1)],
      ["parameter path", (d) => (d.parameters[1].path = "level")],
      ["unknown unit", (d) => (d.parameters[0].unit_id = 9)],
      ["outside", (d) => (d.parameters[0].default = real(2))],
      ["min < max", (d) => (d.parameters[0].max = real(0))],
      ["positive range", (d) => (d.parameters[1].min = real(0))],
      ["enum value", (d) => (d.parameters[2].default = "triangle")],
      ["discrete", (d) => (d.parameters[2].modulation = { kind: "audio" })],
      ["missing hidden", (d) => delete d.parameters[0].hidden],
      ["bus id", (d) => (d.event_buses[0].id = 2)],
      ["supported_layouts", (d) => (d.audio_buses[0].supported_layouts = [])],
      ["factory_presets id", (d) => (d.factory_presets[1].id = 1)],
    ] as [string, (d: any) => void][]) await t.test(text, () => expect("descriptor", text, described(change)));
  });

  test("services", async (t) => {
    const command = { id: "list", parameters: [{ name: "models", type: "files" }], result: "choices", timeout_ms: 1000 };
    for (const [text, fields] of [
      ["name of an action", { commands: [{ ...command, id: "set" }] }],
      ["timeout_ms", { commands: [{ ...command, timeout_ms: 0 }] }],
      ["result", { commands: [{ ...command, result: "files" }] }],
      ["a name and a type", { commands: [{ ...command, parameters: [{ name: "x", type: "choices" }] }] }],
      ["name of its own", { commands: [command, command] }],
      ["name of its own", { file_slots: [{ id: "a b" }] }],
      ["https address", { file_slots: [{ id: "a", terms_url: "javascript:alert(1)" }] }],
      ["must be a Bool", { file_slots: [{ id: "a", writable: 1 }] }],
      ["unknown parameter", { canvases: [{ id: "wave", parameters: [99] }] }],
      ["state_schema", { state_targets: ["song"] }],
      ["unknown value", { state_targets: ["disk"], state_schema: { song: [], user: [] } }],
    ] as const) await t.test(text, () => expect("descriptor", text, described((d) => Object.assign(d, fields))));
    assert.deepEqual(await failures(described((d) => Object.assign(d, { commands: [command, { ...command, id: "一覧" }], state_targets: [] }))), {});
  });

  test("renderer and package", async (t) => {
    const singer = (change?: (d: any) => void) => described(change, load("singer.wasm")), packed = (module: Buffer, ...paths: string[]) => zip([["plugin.wasm", module], ...paths.map((p): [string, string] => [p, "x"])]);
    assert.deepEqual(await failures(packed(singer(), "renderer/main.js", "resources/a")), {});
    assert.deepEqual(await failures(packed(singer((d) => delete d.renderer.timeline), "renderer/main.js", "resources/a")), {});
    assert.deepEqual(await failures(zip([["plugin.wasm", tone]], 8)), {});
    const bus = (d: any) => d.audio_buses.find((b: any) => b.id === 4);
    for (const [rule, text, data] of [
      ["package", "needs a package", singer()],
      ["package", "needs a package", packed(singer(), "renderer/other.js")],
      ["package", "does not name", packed(tone, "renderer/main.js")],
      ["package", "only plugin.wasm", packed(tone, "ui/main.soraotoui")],
      ["package", "not a path", packed(tone, "resources/../a")],
      ["package", "same path twice", packed(tone, "resources/a", "resources/a")],
      ["package", "no plugin.wasm", zip([["resources/a", ""]])],
      ["package", "not a package", packed(tone).subarray(0, -30)],
      ["package", "resources/a is broken", replaced(zip([["plugin.wasm", tone], ["resources/a", "soraoto".repeat(9)]]), "soraoto".repeat(9), "soraotp".repeat(9))],
      ["descriptor", "needs a renderer", singer((d) => delete d.renderer)],
      ["descriptor", "bus_id", singer((d) => (d.renderer.bus_id = 2))],
      ["descriptor", "outputs must have a bus_id", singer((d) => (d.renderer.outputs = [4]))],
      ["descriptor", "each output with the role aux once", singer((d) => (d.renderer.outputs = [{ bus_id: 2, rendered_id: 5 }]))],
      ["descriptor", "name each input bus", singer((d) => delete d.renderer.outputs)],
      ["descriptor", "path", singer((d) => delete bus(d).path)],
      ["descriptor", "neither required nor active", singer((d) => (bus(d).default_active = true))],
      ["descriptor", "unknown parameter", singer((d) => (d.renderer.parameters = [99]))],
      ["descriptor", "control_hz", singer((d) => (d.renderer.control_hz = 0))],
      ["descriptor", "timeout_ms", singer((d) => (d.renderer.timeout_ms = 600_001))],
      ["descriptor", "timeline", singer((d) => (d.renderer.timeline = "bar"))],
    ] as const) await t.test(text, () => expect(rule, text, data));
  });

  test("archive", async (t) => {
    const having = (archives: Buffer[], told = true) => edited(described((d) => (d.archive = told)), (s) => { for (const a of archives) s.addCustom(ARCHIVE, a); });
    const good = zip([["ui/main.soraotoui", "ui A {}"], ["docs/guide.md", "x".repeat(100)]], 8), text9 = "soraoto".repeat(9);
    assert.deepEqual(await failures(having([good])), {});
    // The list says 3 bytes, but there are 100.
    const small = Buffer.from(zip([["docs/a", "x".repeat(100)]], 8)), entry = small.indexOf("PK\x01\x02");
    small.writeUInt32LE(3, entry + 24);
    const moved = Buffer.from(good);
    moved[moved.length - 10]++;
    for (const [text, module] of [
      ["more than one", having([good, good])],
      ["differs from the section", having([good], false)],
      ["differs from the section", having([])],
      ["not a ZIP", having([Buffer.from("PK")])],
      ["not a ZIP", having([replaced(zip([["ui/x", ""]]), "PK\x01\x02", "PK\x01\x09")])],
      ["not where it says", having([moved])],
      ["not a path", having([zip([["ui/../x", ""]])])],
      ["not a path", having([zip([["/ui/x", ""]])])],
      ["not a path", having([zip([["ui\\x", ""]])])],
      ["same path twice", having([zip([["ui/x", ""], ["ui/x", ""]])])],
      ["only ui, resources and docs", having([zip([["main.txt", ""]])])],
      ["more than 200 times", having([zip([["ui/x", Buffer.alloc(1 << 20)]], 8)])],
      ["stored and deflated", having([zip([["ui/x", "x"]], 12)])],
      ["more than 4096", having([zip(Array.from({ length: 4097 }, (_, i) => [`ui/${i}`, ""]))])],
      ["Bad CRC", having([replaced(zip([["docs/guide.md", text9]]), text9, "soraotp".repeat(9))])],
      ["compressed data is broken", having([small])],
    ] as [string, Buffer][]) await t.test(text, () => expect("archive", text, module));
  });

  test("licenses", async (t) => {
    const own = { license: "MIT", text: "x" }, part = { name: "A", license: "MIT OR Apache-2.0", file: "docs/licenses/a.txt" };
    const having = ({ license = own, parts = [], files = [] }: { license?: object | null; parts?: object[] | null; files?: string[] }) => edited(described((d) => Object.assign(d, { license, third_party: parts, archive: files.length > 0 })), (s) => { if (files.length) s.addCustom(ARCHIVE, zip(files.map((f) => [f, "x"]))); });
    assert.deepEqual(await failures(having({ parts: [part], files: ["docs/licenses/a.txt"] })), {});
    assert.deepEqual(await failures(having({ license: { ...own, license: "(MIT OR GPL-2.0+) AND GPL-2.0-only WITH Classpath-exception-2.0" } })), {});
    for (const [text, module] of [
      ["license is missing", having({ license: null })],
      ["third_party is missing", having({ parts: null })],
      ["not an SPDX expression", having({ license: { ...own, license: "MIT or so" } })],
      ["not an SPDX expression", having({ license: { ...own, license: "(MIT" } })],
      ["either text or file", having({ license: { license: "MIT" } })],
      ["either text or file", having({ license: { ...own, file: "docs/licenses/a.txt" }, files: ["docs/licenses/a.txt"] })],
      ["more than 4096", having({ license: { ...own, text: "x".repeat(4097) } })],
      ["https", having({ license: { ...own, url: "javascript:a" } })],
      ["needs a name", having({ parts: [own] })],
      ["the archive has no", having({ parts: [part], files: ["docs/licenses/b.txt"] })],
      ["the archive has no", having({ parts: [{ ...part, file: "docs/guide.md" }], files: ["docs/guide.md"] })],
    ] as const) await t.test(text, () => expect("licenses", text, module));
  });

  test("interface", async (t) => {
    const source = `plugin interface Tone {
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
`;
    const having = (...sources: (string | Uint8Array)[]) => edited(tone, (s) => { for (const text of sources) s.addCustom(INTERFACE, Buffer.from(text as string)); });
    const changed = (from: string, to: string) => { assert.ok(source.includes(from)); return having(source.replaceAll(from, to)); };
    assert.deepEqual(await failures(having(source)), {});
    for (const [text, module] of [
      ["not UTF-8", having(Buffer.from([0xff, 0x0a]))],
      ["normalised", changed("\n", "\r\n")],
      ["normalised", having(source.trimEnd())],
      ["normalised", having(`\ufeff${source}`)],
      ["executable construct 'track'", changed("  // comment", "  track Lead {}")],
      ["version differs", changed("0.1.0", "0.1.1")],
      ["kind differs", changed("kind: instrument", "kind: effect")],
      ["level: id differs", changed("id: 1 ", "id: 7 ")],
      ["level: default differs", changed("0.25", "0.3")],
      ["release: range differs", changed("5ms..", "6ms..")],
      ["release: scale differs", changed("logarithmic", "linear")],
      ["wave: enum values differs", changed("sine soft_square", "sine saw")],
      ["extra: not in the descriptor", changed("parameter wave", "parameter extra: Bool { id: 8 default: true }\n  parameter wave")],
      ["wave: missing", having(source.replace(/.*parameter wave.*\n/, ""))],
      ["more than one", having(source, source)],
    ] as const) await t.test(text, () => expect("interface", text, module));
  });
});

test("command line, with a copy of the single file", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "soraoto-abi-"));
  try {
    const at = (name: string) => path.join(folder, name), copy = at("check.ts"), good = path.join(MODULES, "tone.wasm");
    const run = (...args: string[]) => spawnSync(process.execPath, [copy, ...args], { encoding: "utf8" });
    copyFileSync(SCRIPT, copy);
    writeFileSync(at("bad.wasm"), tone.subarray(0, -5));
    assert.equal(run(good, "--static-only", "--json", at("out.json")).status, 0);
    const report = JSON.parse(readFileSync(at("out.json"), "utf8"));
    assert.deepEqual([report.abi, report.revision, report.static_only, report.results[0].result], ["1.0", abi.REVISION, true, "pass"]);
    assert.equal(run(good, at("bad.wasm"), "--static-only").status, 1);
    for (const wrong of [[at("none.wasm")], [], [good, "--unknown"], [good, "--timeout", "x"]]) assert.equal(run(...wrong).status, 2);
    const all = run(good);
    assert.equal(all.status, 0);
    assert.match(all.stdout, /pass {2}services/);
  } finally { rmSync(folder, { recursive: true }); }
});

describe("dynamic checks", { concurrency: 4 }, () => {
  for (const name of ["tone", "echo", "faults", "sketch"]) test(`${name} conforms and makes sound`, async () => {
    const data = load(`${name}.wasm`);
    assert.deepEqual(await failures(data, {}), {});
    const parsed = abi.staticChecks(data, new abi.Report())!, plugin = new abi.Plugin(new abi.Sandbox(data, parsed), parsed.descriptor).runToProcessing();
    assert.ok(abi.render([plugin], [1], parsed.descriptor)[0].some((out) => [...out.values()].some((samples) => samples.some(Boolean))), "it is silent");
  });

  test("a package with a renderer conforms", async () => assert.deepEqual(await failures(load("singer.soraotoplug"), {}), {}));

  for (const [text, fields] of [
    ["GET_STATE song, which the descriptor does not have,", { state_targets: ["user"] }],
    ["canvas other", { canvases: [{ id: "other", description: "", parameters: [], queues: [] }] }],
  ] as const) test(`services: ${text}`, () => expect("services", text, described((d) => Object.assign(d, fields), load("sketch.wasm")), {}));

  for (const [number, rule, text] of [
    [1, "instances", "static data"],
    [2, "process", "NaN"],
    [3, "process", "outside its instance"],
    [4, "process", "outside its instance"],
    [5, "process", "process trapped"],
    [6, "process", "latency_samples returned -1"],
    [7, "process", "tail_samples returned -2"],
    [8, "process", "process trapped: stopped after 2 seconds"],
    [10, "abi-version", "0x00020000"],
    [11, "layout", "align 24"],
    [12, "lifecycle", "outside its instance"],
    [13, "layout", "accepted"],
    [14, "control", "differs from the soraoto.plugin.v1"],
    [15, "control", "accepted"],
    [16, "parameters", "must fail and change nothing"],
    [17, "control", "short buffer"],
    [18, "lifecycle", "activate before CONFIGURE returned 0"],
    [19, "process", "output_events"],
  ] as const) test(`fault ${number}: ${rule}, ${text}`, () => expect(rule, text, replaced(load("faults.wasm"), "SORAOTO-FAULT:00", `SORAOTO-FAULT:${String(number).padStart(2, "0")}`), { seconds: number === 8 ? 2 : 60 }));
});
