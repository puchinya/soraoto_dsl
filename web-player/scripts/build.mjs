// Writes the deployment files to dist/. Everything the page loads lies in a folder or carries a query named after
// the contents, so that a cache never mixes the files of two versions.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { modules } from "./files.mjs";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(webRoot, "..");
const distRoot = path.join(webRoot, "dist"), assets = path.join(distRoot, "assets", "new");
/** Files of the former engine, which the tests of the C plugins still read. */
const unused = ["audio-graph.js", "instrument-library.js", "plugin-cbor.js", "plugin-host.js", "plugin-interface.js", "plugin-registry.js"];

const built = spawnSync(process.execPath, [path.join(repositoryRoot, "engine", "build.mjs")], { cwd: repositoryRoot, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);

await rm(distRoot, { recursive: true, force: true });
await mkdir(assets, { recursive: true });
await cp(path.join(webRoot, "public"), distRoot, { recursive: true });
await cp(path.join(webRoot, "src", "js"), path.join(assets, "js"), { recursive: true, filter: (file) => !unused.includes(path.basename(file)) });
await cp(path.join(repositoryRoot, "engine", "compiler"), path.join(assets, "engine", "compiler"), { recursive: true, filter: (file) => !file.endsWith(".test.mjs") });
for (const file of ["engine.mjs", "thread.mjs", "worker.mjs", "sink.mjs", "cbor.mjs"]) await cp(path.join(repositoryRoot, "engine", "host", file), path.join(assets, "engine", "host", file));
for (const [served, source] of modules) await cp(path.join(repositoryRoot, source), path.join(distRoot, served));

const hash = createHash("sha256"), loaded = [assets, path.join(distRoot, "wasm")];
for (const root of loaded) {
  const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
  for (const file of files) hash.update(path.relative(root, file)).update(await readFile(file));
}
const build = hash.digest("hex").slice(0, 12);
await rename(assets, path.join(distRoot, "assets", build));
const page = await readFile(path.join(webRoot, "index.html"), "utf8");
await writeFile(path.join(distRoot, "index.html"), page.replace('SORAOTO_BUILD_ID="dev"', `SORAOTO_BUILD_ID="${build}"`).replaceAll('src="assets/', `src="assets/${build}/`));

console.log(`Web player deployment files written to ${path.relative(repositoryRoot, distRoot)}, build ${build}`);
