// The microphone or the audio interface: the permission, the device and its channels.
import workletUrl from "./recorder.worklet.ts?worker&url";
import type { Came, ToRecorder } from "./recorder.worklet.ts";

/** Why there is no input: the user or the page may not, there is none, or another app has it. */
export type Trouble = "denied" | "absent" | "taken" | "unable" | "other";
export interface Device { id: string; name: string }
export interface Opened {
  device: string; channels: number; rate: number; context: AudioContext;
  /** Seconds that the browser says its input takes. */ latency: number;
  /** The browser changes the sound although it was asked not to. */ changed: boolean;
  /** The channels that count, from 0. */ pick(channels: readonly number[]): void;
  monitor(on: boolean): void; close(): void;
}
export function troubleOf(e: unknown): Trouble {
  const name = (e as Error)?.name;
  return name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "absent" : name === "NotReadableError" || name === "AbortError" ? "taken" : name === "NoMediaDevices" ? "unable" : "other";
}
/** Nothing may touch the sound: such filters are made for calls. */
const PLAIN = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const added = new WeakSet<BaseAudioContext>();
/** On iOS the page has to say that it plays and records. */
const mind = (type: "play-and-record" | "auto") => { const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession; if (s) try { s.type = type; } catch { /* Another version of Safari. */ } };

export async function devices(): Promise<Device[]> {
  const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
  return all.filter((d) => d.kind === "audioinput" && d.label && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications").map((d) => ({ id: d.deviceId, name: d.label }));
}
/** Opens an input into the clock of `context`. `came` gets its sound, and `lost` is called when the device goes away. */
export async function openInput(context: AudioContext, device: string, out: AudioNode, { came, lost }: { came(data: Came): void; lost(): void }): Promise<Opened> {
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia) throw Object.assign(new Error("no input"), { name: "NoMediaDevices" });
  const ask = (channels: number) => media.getUserMedia({ audio: { ...PLAIN, channelCount: { ideal: channels }, ...(device && { deviceId: { exact: device } }) } });
  mind("play-and-record");
  let stream: MediaStream | undefined;
  try {
    stream = await ask(2);
    const most = (stream.getAudioTracks()[0].getCapabilities?.().channelCount as { max?: number } | undefined)?.max ?? 2;
    // An interface may have more than two.
    if (most > 2) await stream.getAudioTracks()[0].applyConstraints({ ...PLAIN, channelCount: { ideal: most } }).catch(() => {});
    if (!added.has(context)) { await context.audioWorklet.addModule(new URL(workletUrl, document.baseURI)); added.add(context); }
    const [track] = stream.getAudioTracks(), set = track.getSettings() as MediaTrackSettings & { latency?: number }, channels = Math.max(1, Math.min(32, set.channelCount ?? 2)), own = stream;
    const source = context.createMediaStreamSource(stream), node = new AudioWorkletNode(context, "soraoto-recorder", { outputChannelCount: [2], channelCount: channels, channelCountMode: "explicit", channelInterpretation: "discrete" }), send = (m: ToRecorder, move: Transferable[] = []) => node.port.postMessage(m, move);
    node.port.onmessage = ({ data }: { data: Came }) => { came(data); send({ back: data.sound }, [data.sound.buffer]); };
    let open = true;
    track.onended = () => { if (open) lost(); };
    source.connect(node);
    node.connect(out);
    return {
      device, channels, rate: context.sampleRate, context, latency: set.latency ?? 0, changed: !!(set.echoCancellation || set.noiseSuppression || set.autoGainControl),
      pick: (picks) => send({ picks: [...picks] }), monitor: (on) => send({ monitor: on }),
      close() { if (!open) return; open = false; node.port.onmessage = null; send({ end: true }); source.disconnect(); node.disconnect(); own.getTracks().forEach((t) => t.stop()); mind("auto"); },
    };
  } catch (e) { stream?.getTracks().forEach((t) => t.stop()); mind("auto"); throw e; }
}
