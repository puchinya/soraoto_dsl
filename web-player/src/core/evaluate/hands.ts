// Shares the work of a render among threads.
import type { Bench, Part } from "./bench.ts";
import type { FromBench, ToBench } from "./evaluate.worker.ts";
import type { Table } from "./meter.ts";
import type { Voice } from "./voice.ts";
import type { Beside } from "./words.ts";

/** What renders and listens to sound uses, on whatever threads it runs. */
export interface Hands {
  begin(folder: string, marks: number[], frames: number, parts: Part[]): Promise<void>;
  /** A promise when so much waits already that the render should wait, too. */
  write(tap: number, left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>): Promise<void> | void;
  end(): Promise<{ tables: Map<number, Table>; bytes: number; failed?: string }>;
  read(folder: string, tap: number, from: number, to: number): Promise<[Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]>;
  /** Follows the voice in a part of a tap. Parts that are asked for at once are shared among the threads. */
  voice(folder: string, tap: number, from: number, to: number): Promise<Voice>;
  /** What a tap has in common with the whole sound that it is in, shared among the threads in the same way. */
  beside(folder: string, tap: number, all: number, from: number, to: number): Promise<Beside>;
  /** Forgets the render that goes on. */
  drop(): void;
  remove(folder: string): Promise<void>;
}
const THREADS = 2, WAITING = 64 << 20, REST = 30_000;

/** Two threads that end when nobody has needed them for a while. */
export function hands({ ready, remove }: { /** Before the first file of this tab. */ ready(): Promise<void>; remove(folder: string): Promise<void> }): Hands {
  let threads: Worker[] = [], last = 0, waiting = 0, timer: ReturnType<typeof setTimeout> | undefined, room: { promise: Promise<void>; free(): void } | undefined, busy = false, turn = 0;
  const asked = new Map<number, { done(v: any): void; failed(e: Error): void }>();
  const freed = () => { if (waiting < WAITING / 2) { room?.free(); room = undefined; } };
  function close(why = "it was stopped") { threads.forEach((w) => w.terminate()); threads = []; for (const a of asked.values()) a.failed(new Error(why)); asked.clear(); waiting = 0; freed(); busy = false; }
  function start() {
    const w = new Worker(new URL("./evaluate.worker.ts", import.meta.url), { type: "module" });
    w.addEventListener("message", ({ data }: MessageEvent<FromBench>) => { const a = asked.get(data.id); asked.delete(data.id); if ("error" in data) a?.failed(new Error(data.error)); else a?.done(data.value); rest(); });
    w.addEventListener("error", (e) => { e.preventDefault(); close(e.message || "a thread for measuring did not start"); });
    return w;
  }
  const rest = () => { clearTimeout(timer); if (!asked.size && !busy) timer = setTimeout(() => close(), REST); };
  type Said = ToBench extends infer M ? (M extends { id: number } ? Omit<M, "id"> : never) : never;
  const ask = <T>(thread: number, m: Said, move: Transferable[] = []) => new Promise<T>((done, failed) => { clearTimeout(timer); if (!threads.length) threads = Array.from({ length: THREADS }, start); const id = ++last; asked.set(id, { done, failed }); threads[thread % THREADS].postMessage({ id, ...m }, move); });
  return {
    async begin(folder, marks, frames, parts) { await ready(); busy = true; await Promise.all(Array.from({ length: THREADS }, (_, i) => ask<void>(i, { do: "begin", folder, marks, frames, parts: parts.filter((p) => p.tap % THREADS === i) }))); },
    write(tap, left, right) {
      const size = left.byteLength + right.byteLength;
      waiting += size;
      ask<void>(tap, { do: "write", tap, left, right }, [left.buffer, right.buffer]).then(() => { waiting -= size; freed(); }, () => {});
      if (waiting < WAITING) return;
      if (!room) { let free!: () => void; const promise = new Promise<void>((r) => { free = r; }); room = { promise, free }; }
      return room.promise;
    },
    async end() {
      const all = await Promise.all(Array.from({ length: THREADS }, (_, i) => ask<Awaited<ReturnType<Bench["end"]>>>(i, { do: "end" }))), failed = all.find((a) => a.failed !== undefined)?.failed;
      busy = false; rest();
      return { tables: new Map(all.flatMap((a) => a.tables)), bytes: all.reduce((n, a) => n + a.bytes, 0), ...(failed !== undefined && { failed }) };
    },
    read: (folder, tap, from, to) => ask(tap, { do: "read", folder, tap, from, to }),
    voice: (folder, tap, from, to) => ask(turn++, { do: "voice", folder, tap, from, to }),
    beside: (folder, tap, all, from, to) => ask(turn++, { do: "beside", folder, tap, all, from, to }),
    drop: () => close(),
    remove,
  };
}
