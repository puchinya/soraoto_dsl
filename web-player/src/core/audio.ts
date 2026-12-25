/** The output of the page. One AudioContext serves all songs, because browsers allow only a few. */
export class AudioOutput {
  #create: () => AudioContext;
  context: AudioContext | undefined;
  #awake: { osc: OscillatorNode; gain: GainNode } | undefined;
  constructor(create: () => AudioContext) { this.#create = create; }

  /**
   * iOS allows sound only from within the gesture of the user. Call this before any wait in the handler of the click:
   * the context is made and resumed when it returns. The promise tells whether that worked.
   */
  unlock(): { context: AudioContext; resumed: Promise<void> } {
    if (!this.context || this.context.state === "closed") { this.context = this.#create(); this.#awake = undefined; }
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
