// The renderers of plugins (spec §31.16): one thread for each, which makes one phrase after the other, and the sound that was made.
import type { Files, FromRenderer, Named, ToRenderer } from "./renderer.worker.ts";
import type { RenderRequest, Rendered } from "./types.ts";

/** Milliseconds that a renderer may take to begin, as when it reads a model. */
const BEGINS = 120_000;
/** Milliseconds that a thread without songs stays, as an edit or an export may need it again. */
const LINGERS = 10_000;
const MOST_KEPT = 256 << 20;
/** Requests that a renderer somewhere else has at once: the next one is there already when an answer is on its way. */
const AHEAD = 2;

/** What someone waits for. The one with the smallest `place` comes first. */
export interface Want { place(): number; done(sound: Rendered): void; failed(reason: string): void; progress?(share: number): void }
/** The files of a renderer that runs in a thread of its own, or the port to one that is somewhere else (spec §71.7). */
export type Begin = Files | { port: MessagePort; files: Named[]; sampleRate: number };
interface Job { key: string; request: RenderRequest; wants: Set<Want> }
/** A request that went out. `since` is when its turn came, so it does not count the time behind another one. */
interface Sent { id: number; job: Job; since: number }

/** The sound of phrases by what they were made from. What was not used for the longest time goes first. */
export class Kept {
  #all = new Map<string, Rendered>(); #bytes = 0; #most: number;
  constructor(most = MOST_KEPT) { this.#most = most; }
  static size = (s: Rendered) => [s, ...(s.outputs ?? [])].reduce((n, { audio }) => audio.reduce((m, c) => m + c.byteLength, n), 0);
  get bytes() { return this.#bytes; }
  get(key: string) { const s = this.#all.get(key); if (s) { this.#all.delete(key); this.#all.set(key, s); } return s; }
  set(key: string, sound: Rendered) {
    if (this.#all.has(key)) return;
    this.#all.set(key, sound);
    this.#bytes += Kept.size(sound);
    for (const [k, s] of this.#all) { if (this.#bytes <= this.#most) break; this.#all.delete(k); this.#bytes -= Kept.size(s); }
  }
}

/** How long a renderer took for its last phrases, from the request until the sound was there. */
export class Pace {
  #last: { sound: number; took: number; first: boolean }[] = [];
  /** `first`: the first phrase of a renderer that just began, which may have waited for a model to be read. It tells the pace only as long as nothing else does. */
  add(sound: number, took: number, first = false) {
    if (sound <= 0 || (first && this.#last.length)) return;
    this.#last = [...this.#last.filter((x) => !x.first).slice(-7), { sound, took, first }];
  }
  /** Seconds that a second of sound takes. Null before the first phrase. */
  get mean() { const sum = (k: "sound" | "took") => this.#last.reduce((n, x) => n + x[k], 0); return this.#last.length ? sum("took") / sum("sound") : null; }
  /** The same with room for what takes longer than usual. */
  get careful() {
    const { mean } = this;
    if (mean === null) return UNKNOWN;
    return mean * 1.25 + Math.sqrt(this.#last.reduce((n, x) => n + (x.took / x.sound - mean) ** 2, 0) / this.#last.length);
  }
}
/** What a second of sound may take as long as nobody knows. */
const UNKNOWN = 1.5;

export class Renderer {
  /** Why it does not work any more, until `again`. */
  stopped: string | null = null;
  readonly pace: Pace;
  /** Requests that went to the thread. */
  requests = 0;
  #files: () => Promise<Begin>; #timeout: number; #kept: Kept; #url?: string | URL; #ended: () => void;
  #jobs = new Map<string, Job>(); #worker: any; #ready: Promise<void> | null = null; /** In the order that they are made in. */ #sent: Sent[] = []; #most = 1; #timer?: ReturnType<typeof setTimeout>;
  #begins?: ReturnType<typeof setTimeout>; #id = 0; /** It has made nothing since it began. */ #fresh = true; #crashes = 0; #users = 0; #linger?: ReturnType<typeof setTimeout>;
  constructor({ files, timeout, kept, url, ended, pace = new Pace() }: { pace?: Pace; files(): Promise<Begin>; timeout: number; kept: Kept; url?: string | URL; ended(): void }) { [this.#files, this.#timeout, this.#kept, this.#url, this.#ended] = [files, timeout, kept, url, ended]; this.pace = pace; }

  /** Each user calls the answer once, when it does not need it any more. */
  use() {
    clearTimeout(this.#linger);
    this.#users++;
    let used = true;
    return () => {
      if (!used) return;
      used = false;
      if (--this.#users) return;
      // The next song tries it from the beginning.
      this.stopped = null;
      this.#crashes = 0;
      this.#linger = setTimeout(() => { this.#end(); this.#ended(); }, LINGERS);
      (this.#linger as any).unref?.();
    };
  }

  /** Asks for a phrase. The answer takes it back. */
  want(key: string, request: RenderRequest, want: Want) {
    let job = this.#jobs.get(key);
    if (!job) this.#jobs.set(key, (job = { key, request, wants: new Set() }));
    job.wants.add(want);
    if (this.stopped) queueMicrotask(() => { if (this.stopped && job.wants.has(want)) want.failed(this.stopped); });
    else queueMicrotask(() => void this.#next());
    return () => {
      job.wants.delete(want);
      if (job.wants.size) return;
      if (this.#jobs.get(key) === job) this.#jobs.delete(key);
      for (const s of this.#sent) if (s.job === job) this.#send({ cancel: s.id });
    };
  }
  /** The phrase that is made now, and for how many seconds. */
  get running() { const [r] = this.#sent; return r ? { key: r.job.key, seconds: (performance.now() - r.since) / 1000 } : null; }
  /** The phrases that it was asked for, in the order that they are made in. */
  get asked() { return this.#sent.map((s) => s.job.key); }
  /** Works again after it was stopped. */
  again() { if (!this.stopped) return; this.stopped = null; this.#crashes = 0; void this.#next(); }

  #send(m: ToRenderer) { this.#worker?.postMessage(m); }
  #end() { clearTimeout(this.#timer); clearTimeout(this.#begins); this.#sent = []; this.#worker?.terminate(); this.#worker = undefined; this.#ready = null; this.#fresh = true; }

  async #start() {
    const files = await this.#files(), far = "port" in files, Worker: any = globalThis.Worker ?? (await import("node:worker_threads")).Worker;
    this.#most = far ? AHEAD : 1;
    const worker = this.#worker = far ? behind(files.port) : new Worker(this.#url ?? new URL("./renderer.worker.ts", import.meta.url), { type: "module" });
    await new Promise<void>((resolve, reject) => {
      const timer = this.#begins = setTimeout(() => failed("it did not begin"), BEGINS);
      let begun = false;
      const failed = (reason: string) => { clearTimeout(timer); if (worker !== this.#worker) return; if (begun) this.#crashed(reason); else reject(new Error(reason)); };
      const take = (m: FromRenderer) => { if ("ready" in m) { clearTimeout(timer); begun = true; resolve(); } else if ("broken" in m) failed(m.broken); else if (worker === this.#worker) this.#take(m); };
      if (worker.on) { worker.on("message", take); worker.on("error", (e: Error) => failed(e.message)); }
      else { worker.onmessage = (e: MessageEvent) => take(e.data); worker.onerror = (e: ErrorEvent) => { e.preventDefault?.(); failed(e.message || "its thread did not start"); }; }
      worker.postMessage((far ? { begin: { files: files.files, sampleRate: files.sampleRate } } : { files }) satisfies ToRenderer);
    });
  }
  async #next() {
    if (this.stopped || !this.#jobs.size) { if (!this.#jobs.size) this.#worker?.unref?.(); return; }
    if (!this.#ready) this.#ready = this.#start();
    this.#worker?.ref?.();
    const ready = this.#ready;
    try { await ready; } catch (e) { if (this.#ready === ready) this.#crashed(String((e as Error).message)); return; }
    while (this.#ready === ready && !this.stopped && this.#sent.length < this.#most) {
      const left = [...this.#jobs.values()].filter((j) => !this.#sent.some((s) => s.job === j));
      if (!left.length) return;
      const near = (j: Job) => Math.min(...[...j.wants].map((w) => w.place())), job = left.reduce((a, b) => (near(b) < near(a) ? b : a));
      this.#sent.push({ id: ++this.#id, job, since: performance.now() });
      this.requests++;
      if (this.#sent.length === 1) this.#wait();
      this.#send({ id: this.#id, request: job.request });
    }
  }
  /** Only the first one is made now, so only it can take too long. */
  #wait() { clearTimeout(this.#timer); if (this.#sent.length) this.#timer = setTimeout(() => this.#crashed(`it gave no answer for ${this.#timeout / 1000} s`), this.#timeout); }

  #take(m: Exclude<FromRenderer, { ready: true } | { broken: string }>) {
    const at = this.#sent.findIndex((s) => s.id === m.id);
    if (at < 0) return;
    const { job, since } = this.#sent[at], now = performance.now();
    if ("share" in m) { this.#wait(); job.wants.forEach((w) => w.progress?.(Math.min(1, Math.max(0, m.share)))); return; }
    this.#sent.splice(at, 1);
    if (!at) { if (this.#sent.length) this.#sent[0].since = now; this.#wait(); }
    if ("done" in m) { this.#kept.set(job.key, m.done); this.pace.add(job.request.length / job.request.sample_rate, (now - since) / 1000, this.#fresh); this.#fresh = false; }
    // Nobody hears of a phrase that was taken back, but one that was asked for again after that is made again.
    if (this.#jobs.get(job.key) === job) { this.#jobs.delete(job.key); for (const w of [...job.wants]) if ("done" in m) w.done(m.done); else w.failed(m.failed); }
    void this.#next();
  }
  /** Tries once more with a new thread, and then stops. */
  #crashed(reason: string) {
    this.#end();
    if (this.#crashes++ === 0) { void this.#next(); return; }
    this.stopped = reason;
    for (const job of [...this.#jobs.values()]) for (const w of [...job.wants]) w.failed(this.stopped);
  }
}

/** A port that looks like a thread. The other side closes it. */
function behind(port: MessagePort) {
  const thread = { onmessage: null as ((e: MessageEvent) => void) | null, onerror: null, postMessage: (m: ToRenderer) => port.postMessage(m), terminate() { thread.onmessage = null; port.postMessage({ end: true } satisfies ToRenderer); (port as any).unref?.(); } };
  port.onmessage = (e) => thread.onmessage?.(e);
  return thread;
}

/** The renderers of all songs. Songs that need the same one share it. */
export class Renderers {
  kept: Kept; #all = new Map<string, Renderer>(); /** They stay when a renderer ends. */ #paces = new Map<string, Pace>(); #url?: string | URL;
  constructor(url?: string | URL, most?: number) { this.kept = new Kept(most); this.#url = url; }
  get(id: string, make: { files(): Promise<Begin>; timeout: number }) {
    let r = this.#all.get(id), pace = this.#paces.get(id);
    if (!pace) this.#paces.set(id, (pace = new Pace()));
    if (!r) this.#all.set(id, (r = new Renderer({ ...make, pace, kept: this.kept, url: this.#url, ended: () => { this.#all.delete(id); } })));
    return r;
  }
  /** Requests of all renderers that are there, for tests. */
  get requests() { return [...this.#all.values()].reduce((n, r) => n + r.requests, 0); }
}
