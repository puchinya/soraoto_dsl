// Builds the engine, the relay and the plugins into build/engine/, and the catalog of the compiler. The settings run in parallel.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { makeCatalog } from "./build-catalog.ts";
import { cargo, flags } from "./build-lib.ts";
import { crc32, pack } from "./ui/archive.ts";

const out = new URL("../build/engine/", import.meta.url);
await mkdir(out, { recursive: true });

const results = await Promise.allSettled([
  cargo({ name: "engine", out: "engine", flags: flags.host(2 ** 32), crates: ["soraoto-engine-wasm"], std: "core,alloc" }),
  cargo({ name: "relay", out: "engine", flags: flags.host(2 ** 32), crates: ["soraoto-relay"] }),
  cargo({ name: "plugins", out: "engine", flags: flags.plugin, crates: ["soraoto-example-tone", "soraoto-example-echo", "soraoto-example-sketch", "soraoto-example-faults", "soraoto-example-singer", "soraoto-drum-machine", "soraoto-super-synth", "soraoto-remote"] }),
]);
for (const r of results) if (r.status === "rejected") { console.error(r.reason.message); process.exitCode = 1; }
if (!process.exitCode) await writeFile(new URL("catalog.json", out), JSON.stringify(makeCatalog(out)));
// The package of the example with a renderer (spec §22.1). It is not in the catalog.
if (!process.exitCode) {
  const from = new URL("examples/singer/renderer/", import.meta.url), names = (await readdir(from)).sort();
  const files = [["plugin.wasm", await readFile(new URL("singer.wasm", out))] as const, ...await Promise.all(names.map(async (n) => [`renderer/${n}`, await readFile(new URL(n, from))] as const))];
  await writeFile(new URL("singer.soraotoplug", out), Buffer.from(await pack(files.map(([path, body]) => ({ path, body: new Blob([body]), crc: crc32(body) }))).arrayBuffer()));
}
