// Runs every engine check: DSL compiler, native tests, module build, rendered songs, plugins against C, ABI checker and its own tests.
// The comparison needs the C plugins in build/wasm (cmake --build build/wasm).
// PYTHON selects an interpreter that has wasmtime; without wasmtime the run fails as incomplete.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engine = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(engine);
const python = process.env.PYTHON ?? "python3";
const run = (label, command, args, cwd = root) => new Promise((resolve) => {
  let text = "";
  const child = spawn(command, args, { cwd, timeout: 180_000, killSignal: "SIGKILL" });
  child.stdout.on("data", (d) => (text += d));
  child.stderr.on("data", (d) => (text += d));
  child.on("error", (e) => ((text += e.message), resolve(false)));
  child.on("close", (code, signal) => {
    if (signal) text += `stopped by ${signal}, after 3 minutes at most\n`;
    console.log(`${code === 0 ? "PASS" : "FAIL"} ${label}`);
    if (code !== 0) console.log(text);
    resolve(code === 0);
  });
});
const crates = ["plugin-abi", "plugin-sdk", "plugin-build", "dsp", "physical", "grand-piano", "engine-core", "drum-machine", "super-synth"].map((c) => `soraoto-${c}`).concat(readdirSync(path.join(engine, "crates", "effects")).map((e) => `soraoto-fx-${e}`)).flatMap((c) => ["-p", c]);
const modules = ["tone", "echo", "drum-machine", "super-synth"].map((n) => path.join(root, "build", "engine", `${n}.wasm`));
const abi = path.join(root, "tools", "soraoto-abi");

const compiler = ["language", "shared-instrument", "plan"].map((n) => run(`DSL compiler, ${n}`, process.execPath, [path.join(engine, "compiler", `${n}.test.mjs`)]));
const native = run("native crate tests", "cargo", ["test", ...crates], engine);
const built = await run("module build", process.execPath, [path.join(engine, "build.mjs")]);
const results = [built, native, ...compiler];
if (built) results.push(...[44100, 48000, 96000].flatMap((rate) => [["channel-strip", "sidechain", "reverb", "stereo-delay", "master-limiter", "drum-machine"], ["super-synth", "--part=1/2"], ["super-synth", "--part=2/2"]].map((names) => run(`${names.length > 2 ? "effects and drums" : names.join(" ")} against C, ${rate} Hz`, process.execPath, [path.join(engine, "host", "compare.mjs"), String(rate), ...names]))),
  run("songs through the WebAssembly engine", process.execPath, [path.join(engine, "host", "test.mjs")]), run("ABI check of the plugins", python, [path.join(abi, "soraoto_abi_check.py"), ...modules]), run("ABI checker tests", python, [path.join(abi, "test_soraoto_abi_check.py"), path.join(root, "build", "engine")]));
process.exitCode = (await Promise.all(results)).every(Boolean) ? 0 : 1;
