// What an AI agent asks the user: the question on the screen, who waits for the answer, and the answer until it is fetched.
import type { Session } from "../session.ts";
import type { Document } from "../document.ts";

export type Sound = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
export const LABELS = ["A", "B"] as const;
export type Label = (typeof LABELS)[number];
/** A sound to hear. Whoever plays it takes `sound` away, as it is large. `cut` is negative or 0: the decibels that it was made softer to match the other one. */
export interface Side { label: Label; render: string; sound: Sound | null; cut: number }
export interface Question {
  text: string; sides: Side[]; choices: string[];
  /** What the sounds are of. A sound that was only tried has no bars. */
  of: { bars?: string; sections?: string; channel?: string };
  matched: boolean;
}
/** `chose`: a label, `same`, or one of the choices. */
export interface Reply { chose?: string; comment: string; listened: Label[] }
/** `cuts`: how much softer each sound was, in dB. */
export type Outcome = { reply: Reply; cuts: number[] } | { withdrawn: string } | { error: string };
export const COMMENT = 500;
/** Answers that nobody has fetched. */
const KEPT = 4;
interface Job { key: string; question: Question | null; waiting: number; outcome?: Outcome; finish(o: Outcome): void; done: Promise<Outcome> }

export class Questions {
  #session: Session; #patience: number;
  #job: Job | null = null; #kept = new Map<string, Outcome>(); #document: Document | null;
  #listeners = new Set<(question: Question | null) => void>();
  /** `patience`: milliseconds that one call waits. Some agents give up a call after about 20 seconds. */
  constructor(session: Session, patience = 8000) {
    this.#session = session; this.#patience = patience; this.#document = session.document;
    session.listen(() => {
      if (session.document === this.#document) return;
      this.#document = session.document;
      // The same numbers mean other renders in another song.
      this.#kept.clear();
      this.withdraw("Another song was opened.");
    });
  }
  /** Whether it is on the screen, or answered. */
  has(key: string) { return this.#job?.key === key || this.#kept.has(key); }
  /** The question on the screen. */
  get now() { return this.#job?.question ?? null; }
  listen(listener: (question: Question | null) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #tell() { this.#listeners.forEach((f) => f(this.now)); }

  #end(outcome: Outcome) {
    const job = this.#job;
    if (!job) return false;
    this.#job = null;
    job.outcome = outcome;
    // It stays until a call takes it, so that none is lost between two calls.
    this.#kept.set(job.key, outcome);
    for (const old of [...this.#kept.keys()].slice(0, -KEPT)) this.#kept.delete(old);
    job.finish(outcome);
    this.#tell();
    return job.waiting > 0;
  }
  /** True when the agent waits for it. Otherwise it gets the answer when it asks the next time. */
  answer(reply: Reply) { return this.#end({ reply: { ...reply, comment: reply.comment.trim().slice(0, COMMENT) }, cuts: this.now?.sides.map((s) => s.cut) ?? [] }); }
  withdraw(why: string) { return this.#end({ withdrawn: why }); }

  /** Waits for the answer to the question with this key, or puts it on the screen in place of the last one. Null: there is no answer yet. */
  async ask(key: string, make: () => Promise<Question>, signal?: AbortSignal): Promise<Outcome | null> {
    const kept = this.#kept.get(key);
    if (kept) { this.#kept.delete(key); return kept; }
    if (signal?.aborted) return { withdrawn: "The agent stopped it." };
    if (this.#job?.key !== key) {
      this.withdraw("Another question took its place.");
      let finish!: Job["finish"];
      const done = new Promise<Outcome>((r) => { finish = r; }), fresh: Job = { key, question: null, waiting: 0, finish, done };
      this.#job = fresh;
      make().then((question) => { if (this.#job === fresh) { fresh.question = question; this.#tell(); } }, (e) => { if (this.#job === fresh) this.#end({ error: e instanceof Error ? e.message : String(e) }); });
    }
    const job = this.#job!, aborted = () => { if (this.#job === job) this.withdraw("The agent stopped it."); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal?.addEventListener("abort", aborted, { once: true });
    job.waiting++;
    await Promise.race([job.done, new Promise((r) => { timer = setTimeout(r, this.#patience); })]);
    job.waiting--;
    clearTimeout(timer);
    signal?.removeEventListener("abort", aborted);
    if (!job.outcome) return null;
    this.#kept.delete(key);
    return job.outcome;
  }
}

/** Seconds at both ends in which a part of a song comes and goes, so that its repeat does not click. */
const EDGE = 0.005;
/** Makes a sound ready to repeat, and softer by `cut`. It changes the samples in place. */
export function trimmed(sound: Sound, rate: number, cut = 0): Sound {
  const gain = 10 ** (Math.min(0, cut) / 20), n = sound[0].length, edge = Math.min(Math.round(EDGE * rate), n >> 1);
  for (const x of sound) {
    if (gain !== 1) for (let i = 0; i < n; i++) x[i] *= gain;
    for (let i = 0; i < edge; i++) { x[i] *= i / edge; x[n - 1 - i] *= i / edge; }
  }
  return sound;
}
