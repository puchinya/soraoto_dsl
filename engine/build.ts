// Builds the engine, the relay and the plugins into build/engine/, puts the released plugins next to them, and makes the catalog of the compiler. The settings run in parallel.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { makeCatalog } from "./build-catalog.ts";
import { deflateRawSync } from "node:zlib";
import { cargo, flags } from "./build-lib.ts";
import { released } from "./released.ts";
import { crc32, pack } from "./ui/archive.ts";

const out = new URL("../build/engine/", import.meta.url);
await mkdir(out, { recursive: true });

const results = await Promise.allSettled([
  cargo({ name: "engine", out: "engine", flags: flags.host(2 ** 32), crates: ["soraoto-engine-wasm"], std: "core,alloc" }),
  cargo({ name: "relay", out: "engine", flags: flags.host(2 ** 32), crates: ["soraoto-relay"] }),
  cargo({ name: "plugins", out: "engine", flags: flags.plugin, crates: ["soraoto-example-tone", "soraoto-example-echo", "soraoto-example-sketch", "soraoto-example-faults", "soraoto-example-singer", "soraoto-drum-machine", "soraoto-remote"] }),
]);
for (const r of results) if (r.status === "rejected") { console.error(r.reason.message); process.exitCode = 1; }
/** Makes the package of a plugin (spec §22.1) from its module and the files of its renderer. */
async function packaged(name: string, renderer: URL) {
  const names = (await readdir(renderer)).sort();
  const code = await readFile(new URL(`${name}.wasm`, out)), files = await Promise.all(names.map(async (n) => [`renderer/${n}`, await readFile(new URL(n, renderer))] as const));
  // Servers compress a module on the way, but not a package, so the module in it is compressed here.
  await writeFile(new URL(`${name}.soraotoplug`, out), Buffer.from(await pack([{ path: "plugin.wasm", body: new Blob([deflateRawSync(code, { level: 9 })]), crc: crc32(code), size: code.length }, ...files.map(([path, body]) => ({ path, body: new Blob([body]), crc: crc32(body) }))]).arrayBuffer()));
}
if (!process.exitCode) {
  // The singer is an example, which is not in the catalog.
  await packaged("singer", new URL("examples/singer/renderer/", import.meta.url));
  // The tests load the module itself.
  for (const { module, body, code } of Object.values(await released())) await Promise.all([writeFile(new URL(`${module}.soraotoplug`, out), body), writeFile(new URL(`${module}.wasm`, out), code)]);
  await writeFile(new URL("catalog.json", out), JSON.stringify(makeCatalog(out)));
}
