// Builds the gate modules into build/engine-gate/. The two PIC settings run in parallel.
import { spawn } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const out = path.resolve(engine, "..", "build", "engine-gate");
const common = ["-Ctarget-feature=+simd128,+atomics,+bulk-memory", ...["--shared-memory", "--import-memory"].map((a) => `-Clink-arg=${a}`)];
const fixed = [...common, "-Clink-arg=--max-memory=1073741824", "-Clink-arg=--export-table", "-Clink-arg=--growable-table", "-Clink-arg=--export=__stack_pointer", "-Clink-arg=-zstack-size=65536"];
const pic = [...common, "-Crelocation-model=pic", "-Clink-arg=--max-memory=4294967296", "-Clink-arg=-shared", "-Clink-arg=--experimental-pic"];

function cargo(name, crates, flags) {
  const target = path.join(out, `target-${name}`);
  const args = ["build", "--release", "--target", "wasm32-unknown-unknown", "-Zbuild-std=core", ...crates.flatMap((c) => ["-p", `soraoto-gate-${c}`])];
  return new Promise((resolve, reject) => {
    const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") };
    spawn("cargo", args, { cwd: engine, stdio: "inherit", env }).on("error", reject).on("exit", async (code) => {
      if (code) return reject(new Error(`${name} build failed (${code})`));
      for (const c of crates) await copyFile(path.join(target, "wasm32-unknown-unknown", "release", `soraoto_gate_${c}.wasm`), path.join(out, `${c}.wasm`));
      resolve();
    });
  });
}

await mkdir(out, { recursive: true });
const results = await Promise.allSettled([cargo("fixed", ["host"], fixed), cargo("relay", ["relay"], fixed.map((f) => f.replace("1073741824", "4294967296"))), cargo("pic", ["plugin"], pic)]);
for (const r of results) if (r.status === "rejected") { console.error(r.reason.message); process.exitCode = 1; }
