// Cargo invocation and linker flags shared by the engine's build scripts.
import { spawn } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engine = path.dirname(fileURLToPath(import.meta.url));
const link = (...args: string[]) => args.map((a) => `-Clink-arg=${a}`);
const common = ["-Ctarget-feature=+simd128,+atomics,+bulk-memory", ...link("--shared-memory", "--import-memory")];
export const flags = {
  /** Position-independent plugin module (spec §22.3). */
  plugin: [...common, "-Crelocation-model=pic", ...link("--max-memory=4294967296", "-shared", "--experimental-pic")],
  /** Fixed-address module that owns the function table. */
  host: (maxMemory: number) => [...common, ...link(`--max-memory=${maxMemory}`, "--export-table", "--growable-table", "--export=__stack_pointer", "-zstack-size=65536")],
};

// The first cargo command on a computer installs the toolchain. Several at once would collide, so one runs first.
const ready = new Promise<void>((resolve, reject) => spawn("cargo", ["--version"], { cwd: engine, stdio: ["ignore", "ignore", "inherit"] }).on("error", reject)
  .on("exit", (code) => code ? reject(new Error(`cargo is not ready (${code})`)) : resolve()));
ready.catch(() => {});

/** Builds crates and copies `<crate>.wasm` to build/<out>/, without the `soraoto-` prefix. */
export async function cargo({ name, out, flags, crates, std = "core" }: { name: string; out: string; flags: string[]; crates: string[]; std?: string }) {
  await ready;
  const dir = path.resolve(engine, "..", "build", out), target = path.join(dir, `target-${name}`);
  await mkdir(dir, { recursive: true });
  const args = ["build", "--release", "--target", "wasm32-unknown-unknown", `-Zbuild-std=${std}`, ...crates.flatMap((c) => ["-p", c])];
  const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") };
  const code = await new Promise((resolve, reject) => spawn("cargo", args, { cwd: engine, stdio: "inherit", env }).on("error", reject).on("exit", resolve));
  if (code) throw new Error(`${name} build failed (${code})`);
  for (const c of crates) await copyFile(path.join(target, "wasm32-unknown-unknown", "release", `${c.replaceAll("-", "_")}.wasm`), path.join(dir, `${c.replace(/^soraoto-(example-|gate-)?/, "")}.wasm`));
}
