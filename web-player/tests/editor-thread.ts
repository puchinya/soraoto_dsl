// The thread of an instance behind a screen, played by this thread.
import { setTimeout as wait } from "node:timers/promises";
import { Encoded, decode } from "../../engine/host/cbor.ts";
import { EditorInstance } from "../../engine/host/editor.ts";
import { bytesAsset } from "../../engine/host/services.ts";
import type { Thread } from "../src/core/plugin/editor.ts";

/** The instance on this thread. `silent` never answers these calls, and `adds` are actions that a command gives too. */
export function threads(silent: string[] = [], adds: Record<string, object[]> = {}) {
  const made: { asked: string[]; ended: boolean }[] = [];
  return { made, make(): Thread {
    const me = { asked: [] as string[], ended: false }, files = new Map<string, ReturnType<typeof bytesAsset>>();
    let editor: EditorInstance, last = Promise.resolve();
    made.push(me);
    const thread: Thread = {
      onmessage: null, onerror: null, terminate() { me.ended = true; },
      postMessage(sent: unknown) {
        // The code and the flag to cancel go to a thread without a copy, which this Node call does not do.
        const { begin: b, ...rest } = sent as any, message = { ...structuredClone(rest), begin: b && { ...structuredClone({ given: b.given, resources: b.resources }), module: b.module, blobs: b.blobs, cancel: b.cancel } };
        last = last.then(async () => {
          const { id, begin, do: what, args, blobs } = message as any, answer = (data: object) => { if (!me.ended) thread.onmessage?.({ data: { id, ...data } } as MessageEvent); };
          for (const [uri, blob] of Object.entries((begin?.blobs ?? blobs ?? {}) as Record<string, Blob>)) files.set(uri, bytesAsset(new Uint8Array(await blob.arrayBuffer())));
          try {
            if (begin) { editor = new EditorInstance(begin.module, begin.given, { asset: (uri) => files.get(uri), progress: () => !begin.cancel || !Atomics.load(new Int32Array(begin.cancel), 0) }); return answer({}); }
            me.asked.push(what === "events" ? decode(args[0]).map((e: any) => e.kind).join("+") : what === "run" ? `run ${args[0]}` : what);
            if (silent.includes(args[0])) return;
            const e = editor as any;
            answer({ value: what === "parameters" ? e.setParameters(args[0]) : what === "file" ? e.setFile(args[0]) : what === "body" ? new Blob([...e.body(args[0])]) : what === "run" ? ((out) => ({ ...out, actions: [...out.actions, ...adds[args[0]] ?? []] }))(e.run(args[0], new Encoded(args[1]))) : what === "events" ? e.events(new Encoded(args[0])) : e[what](...args) });
          } catch (e: any) { answer({ error: e.message, status: e.status, broken: e.status === undefined }); }
        });
      },
    };
    return thread;
  } };
}
