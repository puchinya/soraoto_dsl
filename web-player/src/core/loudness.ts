// How loud the page plays, after ITU-R BS.1770.
import { db, loudness, momentary } from "../../../engine/host/loudness.ts";
import workletUrl from "./loudness.worklet.ts?worker&url";

/** LUFS of the last 3 seconds and of everything since the start, and the highest sample in dB. */
export interface Levels { short: number; whole: number; peak: number }
/** Takes the power of each tenth of a second. */
export function gather() {
  const last: number[] = [], blocks: number[] = [], mean = (n: number) => last.slice(-n).reduce((a, b) => a + b, 0) / Math.min(n, last.length);
  let peak = 0;
  return (power: number, top: number): Levels => {
    last.push(power);
    if (last.length > 30) last.shift();
    if (last.length >= 4) blocks.push(mean(4));
    peak = Math.max(peak, top);
    return { short: momentary(mean(30)), whole: loudness(blocks), peak: db(peak * peak) };
  };
}
const added = new WeakSet<BaseAudioContext>();
export async function loudnessMeter(context: AudioContext, from: AudioNode) {
  if (!added.has(context)) { await context.audioWorklet.addModule(new URL(workletUrl, document.baseURI)); added.add(context); }
  const node = new AudioWorkletNode(context, "soraoto-loudness", { numberOfOutputs: 0, channelCount: 2, channelCountMode: "explicit" });
  from.connect(node);
  return {
    start(listener: (levels: Levels) => void) { const next = gather(); node.port.onmessage = ({ data: [power, peak] }: { data: number[] }) => listener(next(power, peak)); },
    close() { node.port.onmessage = null; try { from.disconnect(node); } catch { /* The song took its output away. */ } },
  };
}
export type LoudnessMeter = Awaited<ReturnType<typeof loudnessMeter>>;
