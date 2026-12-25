// Worker entry for browsers and Node.
import { work } from "./thread.mjs";

const node = typeof process !== "undefined" && process.versions?.node;
const port = node ? (await import("node:worker_threads")).parentPort : globalThis;
const run = (data) => {
  let traps;
  try { traps = work(data, () => port.postMessage({ started: true })); }
  catch (e) { port.postMessage({ error: String(e?.message ?? e) }); return; }
  port.postMessage({ stopped: true, traps });
};
if (node) port.once("message", run); else port.onmessage = (e) => run(e.data);
