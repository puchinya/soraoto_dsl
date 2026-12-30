// Runs the instance of a plugin that works for its screen. It may hang or trap; the page then ends this thread.
import { Encoded } from "../../../../engine/host/cbor.ts";
import { EditorInstance, type Given } from "../../../../engine/host/editor.ts";
import type { WindowSound } from "../../../../engine/host/remote.ts";
import { STATUS, assetOf } from "../../../../engine/host/services.ts";

export interface Begin { module: WebAssembly.Module; given: Given; blobs: Record<string, Blob>; resources: Map<string, Uint8Array | Blob>; /** Is not 0 when the user no longer wants the command. */ cancel: SharedArrayBuffer | null }
export type Ask = { id: number; do: string; args: unknown[]; blobs?: Record<string, Blob> };
export type Answer = { id: number; value?: unknown; error?: string; status?: number; broken?: boolean } | { share: number; title: string } | { sound: WindowSound };

const thread = self as unknown as { postMessage(m: Answer): void; onmessage: (e: MessageEvent) => void };
const files = new Map<string, Blob>();
let editor: EditorInstance, told = 0;
const take = (blobs: Record<string, Blob> = {}) => { for (const [uri, blob] of Object.entries(blobs)) files.set(uri, blob); };

const calls: Record<string, (...args: any[]) => unknown> = {
  parameters: (p) => editor.setParameters(p), file: (f) => editor.setFile(f), setState: (t, s) => editor.setState(t, s), state: (t) => editor.state(t), check: (t, s) => editor.check(t, s), files: () => editor.files(),
  /** As a Blob, so that the page gets it without another copy. */
  body: (f) => new Blob([...editor.body(f)]), /** They come as CBOR, because a message to a thread does not tell 1 from 1.0. */
  shelf: (f) => editor.shelf(f), placed: (f) => editor.placed(f),
  run: (id, args) => editor.run(id, new Encoded(args)), events: (list) => editor.events(new Encoded(list)),
};
thread.onmessage = ({ data }: MessageEvent<Ask & { begin?: Begin }>) => {
  const { id } = data;
  try {
    if (data.begin) {
      const { module, given, blobs, resources, cancel } = data.begin, stop = cancel && new Int32Array(cancel);
      take(blobs);
      editor = new EditorInstance(module, given, {
        asset: (uri) => { const body = files.get(uri) ?? resources.get(uri); return body && assetOf(body); },
        progress(share, title) { const now = performance.now(); if (now - told > 60 || share === 0) { told = now; thread.postMessage({ share, title }); } return !stop || !Atomics.load(stop, 0); },
      });
      thread.postMessage({ id });
      return;
    }
    take(data.blobs);
    thread.postMessage({ id, value: calls[data.do](...data.args) });
  } catch (e) {
    const status = (e as { status?: number }).status;
    // After a trap the memory may hold anything.
    thread.postMessage({ id, error: e instanceof Error ? e.message : String(e), status, broken: status === undefined || status === STATUS.badState });
  }
};
