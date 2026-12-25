// Worker entry for browsers and Node.
import { enter } from "./thread.mjs";

const node = typeof process !== "undefined" && process.versions?.node;
const port = node ? (await import("node:worker_threads")).parentPort : globalThis;
let thread;
const run = (data) => {
  let traps;
  try {
    if (data.setup) thread = enter(data); else thread.change(data);
    port.postMessage({ started: true });
    traps = thread.work();
  } catch (e) { port.postMessage({ error: String(e?.message ?? e) }); return; }
  port.postMessage({ stopped: true, traps });
};
if (node) port.on("message", run); else port.onmessage = (e) => run(e.data);
