// Runs every engine check: native tests, module build, rendered songs, ABI checker and its own tests.
// PYTHON selects an interpreter that has wasmtime; without wasmtime the run fails as incomplete.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engine = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(engine);
const python = process.env.PYTHON ?? "python3";
const run = (label, command, args, cwd = root) => new Promise((resolve) => {
  let text = "";
  const child = spawn(command, args, { cwd });
  child.stdout.on("data", (d) => (text += d));
  child.stderr.on("data", (d) => (text += d));
  child.on("error", (e) => ((text += e.message), resolve(false)));
  child.on("close", (code) => {
    console.log(`${code === 0 ? "PASS" : "FAIL"} ${label}`);
    if (code !== 0) console.log(text);
    resolve(code === 0);
  });
});
const crates = ["plugin-abi", "plugin-sdk", "plugin-build", "dsp", "engine-core"].map((c) => `soraoto-${c}`).flatMap((c) => ["-p", c]);
const modules = ["tone", "echo"].map((n) => path.join(root, "build", "engine", `${n}.wasm`));
const abi = path.join(root, "tools", "soraoto-abi");

const native = run("native crate tests", "cargo", ["test", ...crates], engine);
const built = await run("module build", process.execPath, [path.join(engine, "build.mjs")]);
const results = [built, native];
if (built) results.push(run("songs through the WebAssembly engine", process.execPath, [path.join(engine, "host", "test.mjs")]), run("ABI check of the examples", python, [path.join(abi, "soraoto_abi_check.py"), ...modules]), run("ABI checker tests", python, [path.join(abi, "test_soraoto_abi_check.py"), path.join(root, "build", "engine")]));
process.exitCode = (await Promise.all(results)).every(Boolean) ? 0 : 1;
