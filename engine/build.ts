// Builds the engine, the relay and the plugins into build/engine/, and the catalog of the compiler. The settings run in parallel.
import { mkdir, writeFile } from "node:fs/promises";
import { makeCatalog } from "./build-catalog.ts";
import { cargo, flags } from "./build-lib.ts";

const out = new URL("../build/engine/", import.meta.url);
await mkdir(out, { recursive: true });

const results = await Promise.allSettled([
  cargo({ name: "engine", out: "engine", flags: flags.host(2 ** 32), crates: ["soraoto-engine-wasm"], std: "core,alloc" }),
  cargo({ name: "relay", out: "engine", flags: flags.host(2 ** 32), crates: ["soraoto-relay"] }),
  cargo({ name: "plugins", out: "engine", flags: flags.plugin, crates: ["soraoto-example-tone", "soraoto-example-echo", "soraoto-example-sketch", "soraoto-example-faults", "soraoto-drum-machine", "soraoto-super-synth"] }),
]);
for (const r of results) if (r.status === "rejected") { console.error(r.reason.message); process.exitCode = 1; }
if (!process.exitCode) await writeFile(new URL("catalog.json", out), JSON.stringify(makeCatalog(out)));
