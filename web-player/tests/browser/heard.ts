// What goes to the output of the computer, without anybody hearing it.
import type { Page } from "@playwright/test";

/** Must come before the page is opened. */
export const listen = (page: Page) => page.addInitScript(() => {
  const connect = AudioNode.prototype.connect as any, w = window as any;
  w.heard = 0; w.blocks = [];
  // On the thread of the sound, as a busy page would miss some of it.
  const taps = new WeakMap<BaseAudioContext, Promise<void>>(), code = `registerProcessor("heard", class extends AudioWorkletProcessor {
    data = []; process([[c]]) { if (!this.data.length) this.at = currentFrame; this.data.push(c ? c.slice() : new Float32Array(128)); if (this.data.length === 8) { this.port.postMessage({ at: this.at, data: this.data }); this.data = []; } return true; } });`;
  AudioNode.prototype.connect = function (this: AudioNode, to: any, ...more: any[]) {
    if (to instanceof AudioDestinationNode && this instanceof GainNode && this.gain.value > 1e-3) {
      const { context } = this;
      if (!taps.has(context)) taps.set(context, context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" }))));
      void taps.get(context)!.then(() => {
        const tap = new AudioWorkletNode(context, "heard", { numberOfOutputs: 0 });
        let behind = Infinity;
        tap.port.onmessage = ({ data: { at, data } }) => {
          const rate = context.sampleRate, whole = new Float32Array(data.length * 128);
          data.forEach((d: Float32Array, i: number) => whole.set(d, i * 128));
          // The wall clock of the first sample. The message that came soonest tells it best.
          behind = Math.min(behind, performance.timeOrigin + performance.now() - (at + whole.length) / rate * 1000);
          w.blocks.push({ at: behind + at / rate * 1000, frame: at, rate, data: whole });
          for (const v of whole) w.heard = Math.max(w.heard, Math.abs(v));
        };
        connect.call(this, tap);
      });
    }
    return connect.call(this, to, ...more);
  } as any;
});
/** The highest sample since the last call. */
export const peak = (page: Page) => page.evaluate(() => { const w = window as any, p = w.heard ?? 0; w.heard = 0; return p as number; });
/** The runs of sound, with a pause of at least 50 ms between them: when each began, its seconds, and where it does not go on as a tone does. */
export const runs = (page: Page, jump: number) => page.evaluate((jump) => {
  const out: { at: number; length: number; jumps: number[] }[] = [];
  let quiet = Infinity, now: { at: number; length: number; jumps: number[] } | null = null, a = 0, b = 0;
  for (const { at, rate, data } of (window as any).blocks as { at: number; rate: number; data: Float32Array }[]) for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (Math.abs(v) > 1e-3) { if (!now) out.push(now = { at: at + i / rate * 1000, length: 0, jumps: [] }); quiet = 0; } else if (++quiet > rate * 0.05) now = null;
    if (now) { if (quiet < 5) now.length = (at + i / rate * 1000 - now.at) / 1000; if (Math.abs(v - 2 * b + a) > jump) now.jumps.push(Math.round(at + i / rate * 1000 - now.at)); }
    a = b; b = v;
  }
  return out;
}, jump);
