import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { runChecks, threadMain } from "./web/gate-core.mjs";

const self = fileURLToPath(import.meta.url);
if (!isMainThread) parentPort.postMessage(threadMain(workerData));
else {
  const dir = new URL("../../build/engine-gate/", import.meta.url);
  const modules = Object.fromEntries(["host", "plugin", "relay"].map((n) => [n, new WebAssembly.Module(readFileSync(new URL(`${n}.wasm`, dir)))]));
  const spawn = (data) => new Promise((resolve, reject) => new Worker(self, { workerData: data }).once("message", resolve).once("error", reject));
  const { results } = await runChecks(modules, spawn);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.name}${r.detail ? ` (${r.detail})` : ""}`);
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}
