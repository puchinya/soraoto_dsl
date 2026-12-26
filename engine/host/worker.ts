// Worker entry for browsers and Node.
import { callAll, enter } from "./thread.ts";
import type { Begin, Calls, Change } from "./types.ts";

const node = typeof process !== "undefined" && process.versions?.node;
const port: any = node ? (await import("node:worker_threads")).parentPort : globalThis;
let thread: ReturnType<typeof enter>;
const run = (data: Begin | Change | Calls) => {
  if ("calls" in data) { callAll(data).then((called) => port.postMessage({ called }), (e) => port.postMessage({ error: String(e?.message ?? e) })); return; }
  let traps: string[];
  try {
    if ("setup" in data) thread = enter(data); else thread.change(data);
    port.postMessage({ started: true });
    traps = thread.work();
  } catch (e) { port.postMessage({ error: String((e as Error)?.message ?? e) }); return; }
  port.postMessage({ stopped: true, traps });
};
if (node) port.on("message", run); else port.onmessage = (e: MessageEvent) => run(e.data);
