// The two ways of a song to the audio thread: it takes the blocks from the memory of the engine, or it gets them as messages.
import { FRAMES } from "./descriptor.ts";
import type { EngineExports, Status } from "./types.ts";

/** What a song needs of its output. */
export interface Output {
  /** Whether the audio thread takes blocks now. */
  readonly running: boolean;
  /** Lets the output wait until a time of its clock, in seconds. */
  hold(from: number): Promise<void>;
  /** Fades out in 10 ms, and forgets what was not heard yet. */
  stop(): Promise<void>;
  /** Resolves when the audio thread does not touch the song any more. */
  end(): Promise<unknown>;
}

/** Lets other work run. Browsers slow the timers of a hidden page down, but not its messages. */
export const pause = (ms = 0) => (ms || !globalThis.document?.hidden ? new Promise<void>((resolve) => { setTimeout(resolve, ms); }) : breath());
/** Lets messages come in, without the time that a timer takes. */
export const breath = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});
export async function until(done: () => unknown, ms: number, message: string) {
  for (const end = performance.now() + ms; !done(); await pause(2)) if (performance.now() > end) throw new Error(message);
}

/** The audio thread has the memory of the engine. */
export class SharedOutput implements Output {
  #node: AudioWorkletNode; #context: BaseAudioContext; #x: EngineExports; #h: number;
  /** When the output begins to play, in seconds of its clock. */
  #held = 0;
  constructor(node: AudioWorkletNode, context: BaseAudioContext, x: EngineExports, h: number) { [this.#node, this.#context, this.#x, this.#h] = [node, context, x, h]; }
  get running() { return this.#context.state === "running"; }
  /** The answer tells that the output waits. */
  async hold(from: number) {
    if (!from && !this.#held) return;
    this.#held = from;
    const answered = new Promise((resolve) => { this.#node.port.onmessage = resolve; });
    this.#node.port.postMessage(from * this.#context.sampleRate);
    await Promise.race([answered, pause(500)]);
  }
  async stop() {
    if (!this.running) return;
    // Before the time that a song waits for, there is nothing to fade out.
    if (this.#context.currentTime < this.#held) { await this.hold(Infinity); return; }
    this.#x.engine_fade_out(this.#h);
    await until(() => this.#x.engine_faded(this.#h) || !this.running, 1000, "the audio output does not respond");
  }
  /** The audio thread says that it ended, or its context is closed. One that stands still does neither. */
  end() {
    const node = this.#node, context = this.#context, silent = new Promise<void>((resolve) => {
      const look = () => { if (context.state === "closed") done(); }, done = () => { context.removeEventListener("statechange", look); resolve(); };
      node.port.onmessage = done;
      context.addEventListener("statechange", look);
      look();
    });
    node.port.postMessage(null);
    node.disconnect();
    return silent;
  }
}

/** To the audio thread. `serial` counts the stops, so that late answers are told apart. `from` is a frame of its clock. */
export type ToSink = { audio: Float32Array<ArrayBuffer>; end: boolean } | { stop: number; now: boolean } | { from: number } | null;
/** Blocks that were heard since the last stop, at which frame of the clock, and how often there was none. */
export interface FromSink { serial: number; heard: number; frame: number; misses: number }
/** Where the song is at a frame of the clock of its output. */
export interface Place extends Pick<Status, "position" | "finished"> { frame: number }
/** What the song knows about the blocks that were taken last: the place after them, their highest samples per channel, and the sound of the channel that is looked at. */
export interface Taken { position: number; finished: boolean; peaks: number[]; sound: Float32Array | null }

/** Blocks of one message, 10 ms. */
const CHUNK = 4;
/** Blocks that lie ready at the audio thread, 500 ms: the thread that computes also reads files and makes instances. */
export const FULL = 188;

/** The audio thread gets the sound as messages, because it cannot have the memory. */
export class FeedOutput implements Output {
  running = false;
  /** Blocks that shall lie ready. */
  target = FULL;
  misses = 0;
  /** What is heard now, or null before the first block. */
  place: Place | null = null;
  #port: MessagePort; #rate: number; #x: EngineExports; #h: number; #memory: WebAssembly.Memory; #taken: (blocks: number) => Taken; #heard: (peaks: number[], sound: Float32Array[]) => void;
  #sent: (Taken & { until: number })[] = []; #blocks = 0; #past = 0; #serial = 0; #missed = 0; #answered: (() => void) | null = null; #open = false;
  constructor({ port, rate, x, h, memory, taken, heard }: { port: MessagePort; rate: number; x: EngineExports; h: number; memory: WebAssembly.Memory; taken(blocks: number): Taken; /** Some blocks were heard. */ heard(peaks: number[], sound: Float32Array[]): void }) {
    [this.#port, this.#rate, this.#x, this.#h, this.#memory, this.#taken, this.#heard] = [port, rate, x, h, memory, taken, heard];
    port.onmessage = ({ data }: { data: FromSink }) => this.#take(data);
  }
  #post(m: ToSink, transfer: Transferable[] = []) { this.#port.postMessage(m, transfer); }
  #take({ serial, heard, frame, misses }: FromSink) {
    if (serial !== this.#serial) return;
    this.misses += misses - this.#missed;
    [this.#missed, this.#past] = [misses, heard];
    this.#answered?.();
    const sound: Float32Array[] = [];
    let peaks: number[] = [];
    while (this.#sent.length && this.#sent[0].until <= heard) {
      const s = this.#sent.shift()!;
      this.place = { position: s.position, finished: s.finished, frame };
      peaks = s.peaks.map((p, i) => Math.max(p, peaks[i] ?? 0));
      if (s.sound) sound.push(s.sound);
    }
    this.#heard(peaks, sound);
  }
  /** Another channel is looked at. */
  forget() { for (const s of this.#sent) s.sound = null; }
  /** Blocks that wait at the audio thread. */
  get waiting() { return this.#blocks - this.#past; }
  /** The song has begun, so there will be blocks. */
  open() { this.#open = true; this.place = null; }
  /** Sends what is ready, up to the target. Returns whether it sent something. */
  fill() {
    let sent = false;
    while (this.#open && this.waiting < this.target) {
      const blocks = Math.min(CHUNK, this.#x.engine_available(this.#h));
      if (!blocks) break;
      const audio = new Float32Array(blocks * 2 * FRAMES);
      for (let i = 0; i < blocks; i++) audio.set(new Float32Array(this.#memory.buffer, this.#x.engine_pull(this.#h) >>> 0, 2 * FRAMES), i * 2 * FRAMES);
      const taken = this.#taken(blocks);
      this.#sent.push({ ...taken, until: this.#blocks += blocks });
      this.#post({ audio, end: taken.finished }, [audio.buffer]);
      sent = true;
    }
    return sent;
  }
  /** Tells the places of what was not heard yet in the samples of an edited song. */
  move(to: (position: number) => number) { for (const s of [...this.#sent, ...(this.place ? [this.place] : [])]) s.position = to(s.position); }

  async hold(from: number) { this.#post({ from: from * this.#rate }); }
  async stop() {
    this.#open = false;
    const { running } = this;
    this.#post({ stop: ++this.#serial, now: !running });
    [this.#sent, this.#blocks, this.#past, this.#missed] = [[], 0, 0, 0];
    if (!running) return;
    let answered = false;
    this.#answered = () => { answered = true; };
    try { await until(() => answered || !this.running, 1000, "the audio output does not respond"); } finally { this.#answered = null; }
  }
  async end() { this.#open = false; this.#post(null); this.#port.close(); }
}
