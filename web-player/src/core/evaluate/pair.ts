// Plays one or two sounds over and over at the same place, and changes between them without a gap.
import type { Sound } from "./ask.ts";

/** Seconds: how fast a sound comes or goes, and how long after that it is let go. */
const FADE = 0.003, GONE = 0.03;
interface Voice { context: BaseAudioContext; at: number; offset: number; out: AudioNode; whole: GainNode; gains: GainNode[]; sources: AudioBufferSourceNode[] }

export class Pair {
  #buffers: AudioBuffer[]; #voice: Voice | null = null; #place = 0; #chosen = 0;
  constructor(sounds: readonly Sound[], sampleRate: number) {
    this.#buffers = sounds.map((sound) => {
      const buffer = new AudioBuffer({ length: sound[0].length, numberOfChannels: 2, sampleRate });
      sound.forEach((x, i) => buffer.copyToChannel(x, i));
      return buffer;
    });
  }
  /** Seconds of the longest sound. */
  get length() { return Math.max(...this.#buffers.map((b) => b.duration)); }
  get playing() { return !!this.#voice; }
  get place() { const v = this.#voice; return v ? (v.offset + Math.max(0, v.context.currentTime - v.at)) % this.length : this.#place; }

  /** Begins at the place, with all sounds at once. Only the chosen one is heard. */
  play(context: BaseAudioContext, out: AudioNode) {
    this.stop();
    const at = context.currentTime, whole = context.createGain();
    whole.gain.value = 0;
    whole.gain.setTargetAtTime(1, at, FADE);
    whole.connect(out);
    const gains = this.#buffers.map((_, i) => { const g = context.createGain(); g.gain.value = i === this.#chosen ? 1 : 0; g.connect(whole); return g; });
    const sources = this.#buffers.map((buffer, i) => { const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(gains[i]); s.start(at, this.#place % buffer.duration); return s; });
    this.#voice = { context, at, offset: this.#place, out, whole, gains, sources };
  }
  choose(i: number) {
    this.#chosen = i;
    this.#voice?.gains.forEach((g, n) => g.gain.setTargetAtTime(n === i ? 1 : 0, this.#voice!.context.currentTime, FADE));
  }
  seek(seconds: number) {
    const v = this.#voice;
    this.stop();
    this.#place = Math.max(0, Math.min(seconds, this.length - 0.001));
    if (v) this.play(v.context, v.out);
  }
  stop() {
    const v = this.#voice;
    if (!v) return;
    this.#place = this.place;
    this.#voice = null;
    const now = v.context.currentTime;
    v.whole.gain.setTargetAtTime(0, now, FADE);
    v.sources.forEach((s) => s.stop(now + GONE));
    v.sources[0].onended = () => v.whole.disconnect();
  }
}
