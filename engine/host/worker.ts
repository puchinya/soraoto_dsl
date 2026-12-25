// Worker entry for browsers and Node.
import { enter } from "./thread.ts";
import type { Begin, Change } from "./types.ts";

const node = typeof process !== "undefined" && process.versions?.node;
const port: any = node ? (await import("node:worker_threads")).parentPort : globalThis;
let thread: ReturnType<typeof enter>;
const run = (data: Begin | Change) => {
  let traps: string[];
  try {
    if ("setup" in data) thread = enter(data); else thread.change(data);
    port.postMessage({ started: true });
    traps = thread.work();
  } catch (e) { port.postMessage({ error: String((e as Error)?.message ?? e) }); return; }
  port.postMessage({ stopped: true, traps });
};
if (node) port.on("message", run); else port.onmessage = (e: MessageEvent) => run(e.data);
