// The state and files of plugins, and `.soraoto.user` files (spec §70.5, §70.6, §70.11).
// node engine/compiler/state.test.ts [seed]
import { exampleTexts } from "../../tools/soraoto-grammar/grammar.ts";
import { Float, encode } from "../host/cbor.ts";
import type { Catalog } from "./catalog.ts";
import { compile } from "./index.ts";
import { parseUser } from "./parser.ts";
import { type StateMap, type StateValue, readRecord, stateBytes, stateOf, writeFiles, writeSlots, writeState } from "./state.ts";

let failures = 0, seed = Number(process.argv[2] ?? 1);
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296, pick = <T>(a: T[]) => a[Math.floor(random() * a.length)];
const check = (label: string, ok: boolean, detail: unknown = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `: ${detail}`}`); };
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex"), throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };

const HASH = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const catalog: Catalog = Object.fromEntries([["Singer", true], ["Plain", false]].map(([name, state]) => [name, { id: `net.example.${name}`, module: `${name}`, kind: "instrument", parameters: [], presets: {}, ...(state && { state: true, slots: [{ id: "models" }, { id: "takes" }] }) }])) as never;
const song = (body: string, name = "Singer") => { const r = compile(`track Vocal {\n  sound: ${name} {${body}}\n}\nsection A 1 { }\n`, { catalog }); return { device: r.song.channels.find((c) => c.name === "Vocal")?.sound, errors: r.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.line}:${d.column} ${d.message}`) }; };

// Values ----------------------------------------------------------------------------------------------------------

const leaf = (): StateValue => pick<() => StateValue>([
  () => null, () => random() < 0.5, () => Math.floor((random() - 0.5) * 2 ** pick([4, 31, 54])), () => pick([2n ** 53n, -(2n ** 53n), 2n ** 64n - 1n, -(2n ** 63n)]),
  () => new Float(pick([0, 1, -2, 0.1, 1e21, 1.5e-7, 5e-324, 1.7976931348623157e308, (random() - 0.5) * 10 ** Math.floor(random() * 60 - 30)])),
  () => pick(["", "歌", "a\nb\t\"c\"\\", "\u0001\u007f\u0085", "😀", "// no comment", "}"]), () => Uint8Array.from({ length: Math.floor(random() * 50) }, () => random() * 256),
])();
/** Values that the state may still get, so that no list of lists grows without an end. */
let left = 0;
const any = (depth: number): StateValue => (depth <= 0 || left-- <= 0 || random() < 0.4 ? leaf() : random() < 0.5 ? Array.from({ length: random() * 30 }, () => any(depth - 1)) : map(depth - 1));
const map = (depth: number): StateMap => Object.fromEntries(Array.from({ length: random() * 6 }, () => [pick(["a", "b1", "true", "state", "日本", "with blank", "", "__proto__", "1", "c4", "x\ny"]), any(depth)]));
let wrong = "";
for (let i = 0; i < 3000 && !wrong; i++) {
  left = 200;
  const state = map(5), bytes = stateBytes(state), { device, errors } = song(` state ${writeState(state, "    ")} `);
  if (errors.length || hex(stateBytes(device!.state!)) !== hex(bytes)) wrong = `${errors[0]} ${writeState(state)}`;
  else if (hex(stateBytes(stateOf(bytes))) !== hex(bytes)) wrong = `CBOR ${hex(bytes)}`;
}
check("3000 random states keep their values and types in text and in CBOR", !wrong, wrong);
check("whole numbers and others have different types", hex(encode({ a: 1, b: new Float(1) })) === "a26161016162fb3ff0000000000000", hex(encode({ a: 1, b: new Float(1) })));
check("long lists take several lines", writeState({ curve: Array.from({ length: 60 }, (_, i) => new Float(i / 8)) }).split("\n").every((l) => l.length <= 102));
check("a state has limits", throws(() => stateBytes({ a: new Uint8Array(1 << 20) })) && throws(() => stateBytes({ a: Array.from({ length: 40 }).reduce<StateValue>((v) => [v], 1) })));
for (const [label, bytes] of [["a tag", "a16161c001"], ["the same key twice", "a2616101616102"], ["a key that is a number", "a10101"], ["a list", "80"], ["text that goes on", "a000"], ["not a number", "a16161fb7ff8000000000000"]]) check(`CBOR with ${label} is rejected`, throws(() => stateOf(Uint8Array.from(Buffer.from(bytes, "hex")))));

// Mistakes --------------------------------------------------------------------------------------------------------

for (const [body, message] of [
  [" state { a: 1  a: 2 } ", /2:33 There is another a/], [" state { a: 99999999999999999999 } ", /too large/], [" state { a: bytes(\"abc\") } ", /Base64/], [" state { a: bytes(\"YQ=\") } ", /Base64/], [" state { a: bytes(\"YR==\") } ", /Base64/], [" state { a: 3db } ", /3 does not fit/],
  [" state { a: 1.0e999 } ", /too large/], [" state { } state { } ", /another state/], [" inside { state { } } ", /not inside/], [` files { "../a": "sha256:${HASH}" } `, /name of a file/], [" files { \"a\": \"sha256:12\" } ", /64/], [` files { "a": "sha256:${HASH}"  "a": "sha256:${HASH}" } `, /another file/],
  [" slots { others { } } ", /no place others/], [` slots { models { "a": "sha256:${HASH}" } models { } } `, /another models/], [" slots { } slots { } ", /another slots/], [` slots { models { "a/b": "sha256:${HASH}" } } `, /name of a file/],
] as const) { const { errors } = song(body); check(`mistake in${body}`, errors.length === 1 && message.test(errors[0]), JSON.stringify(errors)); }
check("a plugin without a state has none", /keeps no state/.test(song(" state { } ", "Plain").errors[0]), song(" state { } ", "Plain").errors);
check("only a plugin has a state", /belongs to an instrument/.test(compile("track A { humanize { state { } } }", { catalog }).diagnostics[0]?.message));
{
  const files = { "take-1.bin": HASH, "歌 2": HASH }, { device, errors } = song(` files ${writeFiles(files, "    ")} `);
  const slots = { models: { "a \"1\".bin": HASH, "歌": HASH }, takes: { "a": HASH } }, kept = song(` slots ${writeSlots(slots, "    ")} files { "a": "sha256:${HASH}" } `);
  check("files of the user keep their places, names and hashes", !kept.errors.length && JSON.stringify(kept.device!.slots) === JSON.stringify(slots) && JSON.stringify(kept.device!.files) === JSON.stringify({ a: HASH }), kept.errors);
  check("files keep their names and hashes", !errors.length && JSON.stringify(device!.files) === JSON.stringify(files), errors);
}

// `.soraoto.user` -------------------------------------------------------------------------------------------------

{
  const { places, report } = parseUser('// mine\nVocal.sound: Singer {\n  view { page: "detail" }\n  state { zoom: 1.5 }\n}\nVocal.effects.Delay: Delay { view { page: "basic" } }\n');
  check("places of a user file", !report.list.length && places.map((p) => `${p.name.text} ${p.plugin.text} ${!!p.view} ${!!p.state}`).join() === "Vocal.sound Singer true true,Vocal.effects.Delay Delay true false", JSON.stringify(report.list));
  check("values of a user file", writeState(readRecord(places[0].state!, report)) === "{ zoom: 1.5 }");
  const broken = parseUser("Vocal.sound: Singer { view { page: } }\nA.sound: B { }\n???\nC.sound: D { state { x: 1 } }\n");
  check("a mistake in a user file leaves the other places", broken.report.list.length === 2 && broken.places.map((p) => p.name.text).slice(-2).join() === "A.sound,C.sound", JSON.stringify([broken.places.map((p) => p.name.text), broken.report.list.map((d) => `${d.line} ${d.message}`)]));
  let bad = "";
  for (let i = 0; i < 3000; i++) { const t = Array.from({ length: random() * 20 }, () => pick(["{", "}", "a.b", ":", "Singer", "view", "state", "[", "]", "1", '"', "/*", "\n", " "])).join(random() < 0.5 ? " " : ""); try { parseUser(t); } catch (e) { bad ||= `${JSON.stringify(t)} ${e}`; } }
  check("no text breaks the reader", !bad, bad);
}
check("the examples of the specification were read", exampleTexts().some((e) => e.text.includes("take-1.bin")));
console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
