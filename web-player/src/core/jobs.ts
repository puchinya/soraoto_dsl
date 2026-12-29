// Long work that one call begins and other calls ask about, because whoever calls may not wait long. Knows nothing of the work itself.
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Jobs whose end can still be asked for. */
const KEPT = 8;

export type End<T> = { result: T } | { error: string } | { cancelled: string };
export interface Job<T> {
  /** Differs from those of a page that was open before, so that an old one is never taken for a new one. */
  readonly id: string;
  /** Two jobs with the same key do the same. */
  readonly key: string;
  /** From 0 to 1. */
  readonly share: number;
  readonly end: End<T> | null;
  /** Milliseconds that it took so far, or until its end. */
  readonly took: number;
  /** Whether the one who asked for it has heard of its end. */
  told: boolean;
}
export type Work<T> = (progress: (share: number) => void, signal: AbortSignal) => Promise<T>;

class Going<T> implements Job<T> {
  readonly id: string; readonly key: string; share = 0; end: End<T> | null = null; told = false;
  readonly stop = new AbortController(); readonly over: Promise<void>; finish!: () => void; #from = performance.now(); #to = 0;
  constructor(id: string, key: string) { this.id = id; this.key = key; this.over = new Promise((r) => { this.finish = r; }); }
  get took() { return (this.end ? this.#to : performance.now()) - this.#from; }
  /** The first end counts. */
  settle(end: End<T>) { if (this.end) return false; this.#to = performance.now(); this.end = end; this.finish(); return true; }
}

/** One job at a time. A new one takes the place of the one that goes on. */
export class Jobs<T> {
  #tag = Math.random().toString(36).slice(2, 6).padEnd(4, "0"); #count = 0;
  #all: Going<T>[] = []; #last: Promise<unknown> = Promise.resolve();
  #listeners = new Set<(share: number | null) => void>();
  /** Hears how far the job is, and null when none goes on. */
  listen(listener: (share: number | null) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #tell() { const { now } = this; this.#listeners.forEach((f) => f(now ? now.share : null)); }

  /** The one that goes on. */
  get now(): Job<T> | null { return this.#all.find((j) => !j.end) ?? null; }
  /** By its number. Without one, the one that goes on, or else the newest. */
  get(id?: string): Job<T> | undefined { return id === undefined ? this.now ?? this.#all.at(-1) : this.#all.find((j) => j.id === id); }

  #add(key: string) {
    const job = new Going<T>(`j${this.#tag}-${++this.#count}`, key);
    this.#all.push(job);
    for (const old of this.#all.filter((j) => j.end && j !== job).slice(0, Math.max(0, this.#all.length - KEPT))) this.#all.splice(this.#all.indexOf(old), 1);
    return job;
  }
  /** Begins it, or gives the one with the same key that goes on or whose end nobody has heard: a caller that lost the answer asks again. */
  begin(key: string, why: string, work: Work<T>): Job<T> {
    const same = this.#all.findLast((j) => j.key === key && !(j.end && j.told));
    if (same) return same;
    const { now } = this;
    if (now) { this.cancel(why); now.told = true; }
    const job = this.#add(key), { signal } = job.stop;
    // What was stopped still has to clean up.
    this.#last = this.#last.then(async () => {
      if (job.end) return;
      try { job.settle({ result: await work((share) => { if (!job.end) { job.share = share; this.#tell(); } }, signal) }); }
      catch (e) { job.settle({ error: messageOf(e) }); }
      this.#tell();
    });
    this.#tell();
    return job;
  }
  /** One that has nothing to do, as the result is there. */
  ready(key: string, result: T): Job<T> { const job = this.#add(key); job.share = 1; job.settle({ result }); return job; }

  /** Its state changes at once, whatever the work still has to clean up. False when none goes on. */
  cancel(why: string) {
    const job = this.now as Going<T> | null;
    if (!job) return false;
    job.settle({ cancelled: why }); job.stop.abort(); this.#tell();
    return true;
  }
  /** Cancels what goes on, and forgets the results. */
  clear(why: string) { const { now } = this; this.cancel(why); this.#all = this.#all.filter((j) => j === now); }

  /** Waits for its end, but not longer than this. */
  async wait(job: Job<T>, milliseconds: number) {
    if (job.end || !(milliseconds > 0)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([(job as Going<T>).over, new Promise((r) => { timer = setTimeout(r, milliseconds); })]);
    clearTimeout(timer);
  }
}
