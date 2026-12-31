/** How this device plays. `limit` is the loudest that comes out, in dB. An empty `sink` is the usual output of the computer. */
export interface Output { sink: string; latency: "interactive" | "balanced" | "playback"; limit: number }
const outs = new WeakMap<BaseAudioContext, AudioNode>();
/** Where everything that is heard goes. */
export const outOf = (context: BaseAudioContext): AudioNode => outs.get(context) ?? context.destination;
export const choosesSink = () => typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;

/** Milliseconds: how long an output that sounded before may take to go on, and how long a new one may take to begin. */
const AGAIN = 2500, FIRST = 5000;
/** Milliseconds that a clock may stand still in a context that says it runs: one that sounded before, and any other, which may only begin late. */
const STUCK = 300, LATE = 1000;
/** The most that one look counts, as a busy page or a device that sleeps looks late. */
const LOOK = 100;
/** A context that is waited for. */
interface Start { context: AudioContext; resume(): void }

/** The output of the page. One AudioContext serves all songs, because browsers allow only a few. */
export class AudioOutput {
  #create: (latency: Output["latency"]) => AudioContext;
  #gain: GainNode | undefined;
  #output: Output = { sink: "", latency: "balanced", limit: 0 };
  /** The chosen output is not there. */
  failed: (e: unknown) => void = () => {};
  /** The system took the sound away: a call, another app, or a device that sleeps. */
  stopped: () => void = () => {};
  /** An output that said it runs stood still, and is started again. */
  restarted: (contexts: number) => void = () => {};
  context: AudioContext | undefined;
  #awake = new Map<AudioContext, { osc: OscillatorNode; gain: GainNode }>();
  /** Takes the place of the context when that does not go on. */
  #spare: AudioContext | undefined;
  #opening: Promise<AudioContext> | undefined;
  #starts = new Set<Start>();
  #restarting: Promise<void> | undefined;
  /** Suspended by the page itself, to start them again. The system did not take these away. */
  #paused = new Set<AudioContext>();
  #doubted = false;
  #switching = 0;
  constructor(create: (latency: Output["latency"]) => AudioContext) { this.#create = create; }

  /**
   * iOS allows sound only from within the gesture of the user. Call this before any wait in the handler of the click:
   * all contexts are made and resumed when it returns. A context that may not go on gets a spare one next to it, because
   * after a wait it would be too late to make one. The promise gives the context that runs.
   */
  unlock(): Promise<AudioContext> {
    if (this.#opening) { for (const c of [this.context, this.#spare]) if (c) { this.#keepAwake(c); c.resume().catch(() => {}); } return this.#opening; }
    const opening = this.#opening = this.#open().finally(() => { if (this.#opening === opening) this.#opening = undefined; });
    // The caller waits for it later.
    opening.catch(() => {});
    return opening;
  }
  /** Nothing may be waited for before both contexts are there. */
  async #open() {
    const old = this.context?.state === "closed" ? undefined : this.context, now = old ?? this.#make();
    if (!old) { this.context = now; this.#wire(now); }
    this.#keepAwake(now);
    const doubted = this.#doubted || now.state !== "running", going = old && !doubted ? Promise.resolve() : this.#runs(now, old ? AGAIN : FIRST);
    this.#doubted = false;
    let spare: AudioContext | undefined, instead: Promise<void> | undefined;
    if (old && doubted) {
      // A browser that has no room for another one still has the first.
      try { spare = this.#spare = this.#make(); this.#keepAwake(spare); instead = this.#runs(spare, FIRST); instead.catch(() => {}); } catch { /* The first one tells what is wrong. */ }
    }
    const gone = () => this.context !== now;
    let dead = false;
    try {
      try { await going; }
      catch (e) {
        if (!instead || gone()) throw e;
        // It would hold the dead output, which the other one shares.
        if (now.state === "running") { dead = true; now.suspend().catch(() => {}); }
        await instead;
        if (gone()) throw e;
        this.#leave(now);
        this.#spare = undefined;
        this.#wire(this.context = spare!);
      }
      if (!this.context) throw new Error("AudioContext is closed");
      // Being started again is no reason to doubt it.
      this.#doubted = false;
      return this.context;
    } catch (e) {
      this.#doubted = true;
      // One that stands still would keep its dead output. The next press begins with a new one.
      if (this.context === now && (dead || now.state === "running")) { this.context = undefined; this.#leave(now); }
      throw e;
    }
    finally { if (spare && spare === this.#spare) { this.#spare = undefined; this.#leave(spare); } }
  }
  /** WebKit may have suspended the context while a song was loading. */
  async again(context: AudioContext) { if (context.state !== "running") await this.#runs(context, FIRST); }
  /** Waits until the clock moves. A context may say that it runs while nothing comes out, and `resume` may never answer. */
  async #runs(context: AudioContext, limit: number) {
    let refused: { e: unknown } | undefined, time = context.currentTime, moves = 0, waited = 0, stuck = 0, patience = limit === AGAIN ? STUCK : LATE;
    const start: Start = { context, resume() { try { context.resume().catch((e) => { refused = { e }; }); } catch (e) { refused = { e }; } } };
    this.#starts.add(start);
    try {
      start.resume();
      while (moves < 2) {
        const last = performance.now();
        await new Promise((r) => setTimeout(r, 10));
        const passed = Math.min(performance.now() - last, LOOK);
        waited += passed;
        if (refused) throw refused.e;
        // A clock that moves now stops again as soon as the context is suspended.
        if (this.#restarting && waited <= limit) { stuck = 0; continue; }
        if (context.state === "running" && context.currentTime !== time) { time = context.currentTime; moves++; }
        else if (context.state === "closed" || waited > limit) throw new Error(`AudioContext is ${context.state}`);
        else if (context.state === "running" && (stuck += passed) >= patience) { stuck = 0; patience = LATE; this.#restart(); }
      }
    } finally { this.#starts.delete(start); this.#paused.delete(context); }
  }
  /**
   * iOS closes the output below a context when the device is locked, and the context still says that it runs. To resume it
   * does nothing then. WebKit has one output for all contexts of a page, and opens it again only for the first one after
   * none of them ran. So all that stand still are suspended, and only then resumed.
   */
  #restart() {
    const all = [...this.#starts].filter(({ context }) => context.state === "running");
    this.restarted(all.length);
    for (const { context } of all) this.#paused.add(context);
    const done = this.#restarting = Promise.race([Promise.all(all.map(({ context }) => context.suspend().catch(() => {}))), new Promise((r) => setTimeout(r, LATE))]).then(() => {
      if (this.#restarting === done) this.#restarting = undefined;
      for (const s of all) if (this.#starts.has(s)) s.resume();
    });
  }
  /** The page was out of sight, so nobody knows whether the output still works. */
  doubt() { this.#doubted = true; }
  /** Whether the output changes its device, which stops it for a moment. */
  get switching() { return this.#switching > 0; }

  #make() {
    const context = this.#create(this.#output.latency);
    context.onstatechange = () => this.#look(context);
    return context;
  }
  #look(context: AudioContext) {
    if (context !== this.context || context.state === "running" || this.switching || this.#paused.has(context)) return;
    this.#doubted = true;
    this.stopped();
  }
  #leave(context: AudioContext) { this.#awake.delete(context); context.close().catch(() => {}); }
  /** Cuts at full scale, as the output does, and only then turns down. So nothing is louder than the limit. */
  #wire(context: AudioContext) {
    const shaper = context.createWaveShaper(), gain = this.#gain = context.createGain();
    shaper.curve = new Float32Array([-1, 0, 1]);
    gain.gain.value = 10 ** (this.#output.limit / 20);
    shaper.connect(gain);
    gain.connect(context.destination);
    outs.set(context, shaper);
    if (this.#output.sink) this.#sink(context);
  }
  #sink(context: AudioContext) {
    const done = (context as AudioContext & { setSinkId?(id: string): Promise<void> }).setSinkId?.(this.#output.sink);
    if (!done) return;
    this.#switching++;
    void done.catch((e) => this.failed(e)).finally(() => { this.#switching--; this.#look(context); });
  }
  /** Tells whether the context has to be made again. */
  set(next: Output): boolean {
    const was = this.#output, { context } = this;
    this.#output = next;
    if (!context) return false;
    if (was.limit !== next.limit) this.#gain!.gain.setTargetAtTime(10 ** (next.limit / 20), context.currentTime, 0.01);
    if (was.sink !== next.sink) this.#sink(context);
    return was.latency !== next.latency;
  }
  /** WebKit may suspend a context without sound while the song is loading. An oscillator that nobody hears prevents it. */
  #keepAwake(context: AudioContext) {
    if (this.#awake.has(context)) return;
    const osc = context.createOscillator(), gain = context.createGain();
    osc.frequency.value = 20;
    gain.gain.value = 1e-7;
    osc.connect(gain);
    gain.connect(context.destination);
    osc.start();
    this.#awake.set(context, { osc, gain });
  }
  rest() {
    for (const { osc, gain } of this.#awake.values()) {
      try { osc.stop(); } catch { /* It has ended with its context. */ }
      osc.disconnect();
      gain.disconnect();
    }
    this.#awake.clear();
  }
  close() {
    const all = [this.context, this.#spare];
    this.context = this.#spare = this.#opening = undefined;
    for (const context of all) if (context) this.#leave(context);
  }
}
