// Runs every engine check: DSL compiler, native tests, module build, rendered songs, sounds, piano against recordings, ABI checker and its own tests.
// PYTHON selects an interpreter that has wasmtime; without wasmtime the run fails as incomplete.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engine = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(engine);
const python = process.env.PYTHON ?? "python3";
const run = (label: string, command: string, args: string[], cwd = root) => new Promise<boolean>((resolve) => {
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
const crates = ["plugin-abi", "plugin-sdk", "plugin-build", "dsp", "physical", "grand-piano", "acoustic-guitar", "engine-core", "drum-machine", "super-synth"].map((c) => `soraoto-${c}`).concat(readdirSync(path.join(engine, "crates", "effects")).map((e) => `soraoto-fx-${e}`)).concat("piano-fit");
const modules = ["tone", "echo", "sketch", "drum-machine"].map((n) => `${n}.wasm`).concat("super-synth.soraotoplug", "singer.soraotoplug").map((n) => path.join(root, "build", "engine", n));
const abi = path.join(root, "tools", "soraoto-abi");

const compiler = [...["parser", "state", "compile", "plan", "midi"].map((n) => run(`DSL compiler, ${n}`, process.execPath, [path.join(engine, "compiler", `${n}.test.ts`)])), run("screens of plugins", process.execPath, [path.join(engine, "ui", "screen.test.ts")]), run("catalog", process.execPath, [path.join(engine, "build-catalog.test.ts")]), run("sound and packing of a sound server", process.execPath, [path.join(engine, "host", "sound.test.ts")])];
// The synthesizer plays all its presets, so it has a time limit of its own.
const synth = "soraoto-super-synth", native = run("native crate tests", "cargo", ["test", ...crates.filter((c) => c !== synth).flatMap((c) => ["-p", c])], engine).then(async (ok) => [ok, await run("native tests of the synthesizer", "cargo", ["test", "-p", synth], engine)]);
const built = await run("module build", process.execPath, [path.join(engine, "build.ts")]);
const results = [built, ...await native, ...compiler];
// These tests play in real time, so nothing else runs beside them. The second time one thread computes everything.
if (built) for (const way of [[], ["--alone"]]) for (const [label, file] of [["songs through the WebAssembly engine", "test"], ["edits while playing", "update.test"], ["voices of a renderer", "render.test"]]) results.push(await run(`${label}${way.length ? ", one thread" : ""}`, process.execPath, [path.join(engine, "host", `${file}.ts`), ...way]));
if (built) results.push(await run("instruments of a sound server", process.execPath, [path.join(engine, "host", "remote.test.ts")]));
if (built) results.push(...["shared", "isolated"].map((m) => run(`sounds of all presets, ${m}`, process.execPath, [path.join(engine, "host", "sounds.test.ts"), `--${m}`])),
  run("piano against recordings", process.execPath, [path.join(engine, "crates", "soraoto-grand-piano", "recordings", "recordings.test.ts")]), ...["reference", "salamander-metrics"].map((n) => run(`recordings, ${n}`, process.execPath, [path.join(engine, "crates", "soraoto-grand-piano", "salamander", `${n}.test.ts`)])),
  run("screens of the bundled plugins", process.execPath, [path.join(engine, "ui", "bundled.test.ts")]), run("instances behind screens", process.execPath, [path.join(engine, "host", "editor.test.ts")]),
  run("ABI check of the plugins", python, [path.join(abi, "soraoto_abi_check.py"), ...modules]), run("ABI checker tests", python, [path.join(abi, "test_soraoto_abi_check.py"), path.join(root, "build", "engine")]));
process.exitCode = (await Promise.all(results)).every(Boolean) ? 0 : 1;
