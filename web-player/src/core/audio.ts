/** How this device plays. `limit` is the loudest that comes out, in dB. An empty `sink` is the usual output of the computer. */
export interface Output { sink: string; latency: "interactive" | "balanced" | "playback"; limit: number }
const outs = new WeakMap<BaseAudioContext, AudioNode>();
/** Where everything that is heard goes. */
export const outOf = (context: BaseAudioContext): AudioNode => outs.get(context) ?? context.destination;
export const choosesSink = () => typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;

/** The output of the page. One AudioContext serves all songs, because browsers allow only a few. */
export class AudioOutput {
  #create: (latency: Output["latency"]) => AudioContext;
  #gain: GainNode | undefined;
  #output: Output = { sink: "", latency: "balanced", limit: 0 };
  /** The chosen output is not there. */
  failed: (e: unknown) => void = () => {};
  context: AudioContext | undefined;
  #awake: { osc: OscillatorNode; gain: GainNode } | undefined;
  constructor(create: (latency: Output["latency"]) => AudioContext) { this.#create = create; }

  /**
   * iOS allows sound only from within the gesture of the user. Call this before any wait in the handler of the click:
   * the context is made and resumed when it returns. The promise tells whether that worked.
   */
  unlock(): { context: AudioContext; resumed: Promise<void> } {
    if (!this.context || this.context.state === "closed") { this.context = this.#create(this.#output.latency); this.#awake = undefined; this.#wire(this.context); }
    const { context } = this;
    this.#keepAwake(context);
    let resumed: Promise<void> = Promise.resolve();
    if (context.state !== "running") {
      try { resumed = Promise.resolve(context.resume()); }
      catch (e) { resumed = Promise.reject(e); }
      // The caller waits for it later.
      resumed.catch(() => {});
    }
    return { context, resumed };
  }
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
  #sink(context: AudioContext) { (context as AudioContext & { setSinkId?(id: string): Promise<void> }).setSinkId?.(this.#output.sink).catch((e) => this.failed(e)); }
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
    if (this.#awake) return;
    const osc = context.createOscillator(), gain = context.createGain();
    osc.frequency.value = 20;
    gain.gain.value = 1e-7;
    osc.connect(gain);
    gain.connect(context.destination);
    osc.start();
    this.#awake = { osc, gain };
  }
  rest() {
    const awake = this.#awake;
    this.#awake = undefined;
    if (!awake) return;
    try { awake.osc.stop(); } catch { /* It has ended with its context. */ }
    awake.osc.disconnect();
    awake.gain.disconnect();
  }
  close() {
    const { context } = this;
    this.#awake = this.context = undefined;
    context?.close().catch(() => {});
  }
}
