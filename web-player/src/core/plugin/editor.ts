// Talks to the thread with the instance behind a screen, and ends it when it does not answer (spec §70.3).
import { encode } from "../../../../engine/host/cbor.ts";
import type { Drawing, FileOf, Given, Listed, Region, Target, UiOutput } from "../../../../engine/host/editor.ts";
import type { WindowSound } from "../../../../engine/host/remote.ts";
import type { Descriptor, Value } from "../../../../engine/host/types.ts";
import { threaded } from "../../../../engine/host/services.ts";
import type { Answer, Begin } from "./editor.worker.ts";

const CANCELLED = -10, USUAL = 2000;
export class EditorError extends Error { cancelled: boolean; constructor(message: string, cancelled = false) { super(message); this.cancelled = cancelled; } }
export interface Thread { postMessage(message: unknown): void; terminate(): void; onmessage: ((e: MessageEvent) => void) | null; onerror: ((e: ErrorEvent) => void) | null; /** Asks the running command to end, where no shared memory can. */ cancel?(): void }

export class Editor {
  readonly descriptor: Descriptor;
  #thread: Thread; /** Without shared memory a running command cannot hear that it shall end. */ #stop = threaded() ? new SharedArrayBuffer(4) : null; #next = 0; #over: string | null = null;
  #waiting: { id: number; done(value: any): void; failed(e: Error): void; timer: ReturnType<typeof setTimeout> } | null = null;
  #last: Promise<unknown> = Promise.resolve();
  /** Tells once why the instance ended by itself. */
  ended: (reason: string) => void = () => {};
  progress: (share: number, title: string) => void = () => {};
  /** Sound of the window that the instrument has opened. */
  heard: (sound: WindowSound) => void = () => {};

  constructor(descriptor: Descriptor, begin: Omit<Begin, "cancel">, thread: Thread) {
    this.descriptor = descriptor;
    this.#thread = thread;
    thread.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ("share" in data) { this.progress(data.share, data.title); return; }
      if ("sound" in data) { if (this.#over === null) this.heard(data.sound); return; }
      const w = this.#waiting;
      if (!w || w.id !== data.id) return;
      clearTimeout(w.timer);
      this.#waiting = null;
      if (data.error === undefined) { w.done(data.value); return; }
      w.failed(new EditorError(data.error, data.status === CANCELLED));
      if (data.broken) this.#end(data.error);
    };
    thread.onerror = (e) => { e.preventDefault?.(); this.#end(e.message || "the thread did not start"); };
    // The thread has to be loaded first.
    void this.#ask({ begin: { ...begin, cancel: this.#stop } }, 15_000).catch(() => {});
  }
  get over() { return this.#over; }
  /** One after the other. The time counts from when the thread can begin. */
  #ask(message: object, limit = USUAL): Promise<any> {
    const next = this.#last.then(() => new Promise((done, failed) => {
      if (this.#over !== null) { failed(new EditorError(this.#over)); return; }
      const id = ++this.#next;
      this.#waiting = { id, done, failed, timer: setTimeout(() => this.#end(`no answer in ${limit / 1000} s`), limit) };
      this.#thread.postMessage({ ...message, id });
    }));
    this.#last = next.catch(() => {});
    return next;
  }
  #end(reason: string, cancelled = false) {
    if (this.#over !== null) return;
    this.#over = reason;
    this.#thread.terminate();
    const w = this.#waiting;
    this.#waiting = null;
    if (w) { clearTimeout(w.timer); w.failed(new EditorError(reason, cancelled)); }
    this.ended(reason);
  }
  close(cancelled = false) { this.ended = () => {}; this.#end("closed", cancelled); }

  parameters(params: Record<string, Value>): Promise<void> { return this.#ask({ do: "parameters", args: [params] }); }
  state(target: Target): Promise<Uint8Array> { return this.#ask({ do: "state", args: [target] }); }
  setState(target: Target, state: Uint8Array): Promise<void> { return this.#ask({ do: "setState", args: [target, state] }); }
  check(target: Target, state: Uint8Array): Promise<{ path: string; message: string }[]> { return this.#ask({ do: "check", args: [target, state] }); }
  setFile(file: FileOf, body: Blob): Promise<void> { return this.#ask({ do: "file", args: [file], blobs: { [file.uri]: body } }); }
  files(): Promise<Listed[]> { return this.#ask({ do: "files", args: [] }); }
  /** A large file takes longer than one answer. */
  body(file: Pick<Listed, "name" | "size" | "slot">): Promise<Blob> { return this.#ask({ do: "body", args: [file] }, USUAL + file.size / 5000); }
  /** Tells what the places that the plugin writes itself have now. */
  shelf(files: FileOf[], blobs: Record<string, Blob>): Promise<UiOutput> { return this.#ask({ do: "shelf", args: [files], blobs }); }
  /** Where a file is now that the plugin has written. */
  placed(file: FileOf, body: Blob): Promise<void> { return this.#ask({ do: "placed", args: [file], blobs: { [file.uri]: body } }); }
  events(events: object[]): Promise<UiOutput> { return this.#ask({ do: "events", args: [encode(events)] }); }
  /** `blobs` has the bodies behind the files among the arguments. */
  async run(id: string, args: unknown[], blobs: Record<string, Blob> = {}): Promise<UiOutput> {
    const limit = this.descriptor.commands?.find((c) => c.id === id)?.timeout_ms ?? USUAL;
    return this.#ask({ do: "run", args: [id, encode(args)], blobs }, limit).finally(() => { if (this.#stop) Atomics.store(new Int32Array(this.#stop), 0, 0); });
  }
  /** Asks the running command to end. It ends when it tells how far it is, or at its time limit. False when it cannot be asked; then only the end of the instance helps. */
  cancel() { if (this.#thread.cancel) { this.#thread.cancel(); return true; } if (this.#stop) Atomics.store(new Int32Array(this.#stop), 0, 1); return !!this.#stop; }
}
export type { Drawing, FileOf, Given, Listed, Region, Target, UiOutput };
