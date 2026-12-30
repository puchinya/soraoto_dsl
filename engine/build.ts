// Builds the engine, the relay and the plugins into build/engine/, and the catalog of the compiler. The settings run in parallel.
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeCatalog } from "./build-catalog.ts";
import { deflateRawSync } from "node:zlib";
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
/** Makes the package of a plugin (spec §22.1) from its module and the files of its renderer. */
async function packaged(name: string, renderer?: URL) {
  const names = renderer ? (await readdir(renderer)).sort() : [];
  const code = await readFile(new URL(`${name}.wasm`, out)), files = await Promise.all(names.map(async (n) => [`renderer/${n}`, await readFile(new URL(n, renderer))] as const));
  // Servers compress a module on the way, but not a package, so the module in it is compressed here.
  await writeFile(new URL(`${name}.soraotoplug`, out), Buffer.from(await pack([{ path: "plugin.wasm", body: new Blob([deflateRawSync(code, { level: 9 })]), crc: crc32(code), size: code.length }, ...files.map(([path, body]) => ({ path, body: new Blob([body]), crc: crc32(body) }))]).arrayBuffer()));
}
if (!process.exitCode) {
  // The singer is an example, which is not in the catalog.
  await Promise.all([packaged("super-synth"), packaged("singer", new URL("examples/singer/renderer/", import.meta.url))]);
  const diffSingerDir = process.env.SORAOTO_DIFF_SINGER_DIR;
  if (diffSingerDir) {
    const diffSinger = path.join(path.resolve(diffSingerDir), "dist/diff-singer.soraotoplug");
    if (existsSync(diffSinger)) await copyFile(diffSinger, new URL("diff-singer.soraotoplug", out));
  }
  await writeFile(new URL("catalog.json", out), JSON.stringify(makeCatalog(out)));
}
