// Writes the channels of a song as WAV files of one length, in a ZIP (spec §52.5).
import type { Render, Tap } from "../../../engine/compiler/song.ts";
import { crc32, pack } from "../../../engine/ui/archive.ts";
import type { Made } from "./song.ts";
import { type WavOptions, gainFor, headerSize, wavHeader, wavSamples } from "./wav.ts";

/** What the reader chooses on the screen. */
export interface StemChoice { channels: string[]; tap: Tap; sampleRate: number; bitDepth: number; normalize: Render["normalize"] }
/** Renders the channels at once. `begin` hears the length before the first sound, and `block` gets the parts of each channel in order. */
export type StemSource = (hear: { begin(frames: number): void; block(stem: number, channels: Float32Array[], at: number): void; progress(share: number): void }) => Promise<void>;

/** The largest ZIP that this app writes, without its lists. */
const MOST = 2 ** 32 - 2 ** 20;

/** The names of the files. Some systems hold `Lead` and `lead` for one. */
export function stemFiles(first: string, channels: string[]) {
  const used = new Set<string>();
  return channels.map((name) => {
    let file = name, n = 2;
    while (used.has(file.toLowerCase())) file = `${name}-${n++}`;
    used.add(file.toLowerCase());
    return `${first}-${file}.wav`;
  });
}

export async function writeStems(files: string[], { sampleRate, ...options }: WavOptions & { sampleRate: number }, source: StemSource, onProgress: (share: number) => void = () => {}): Promise<Blob> {
  const { normalize } = options, direct = normalize === "off", share = direct ? 1 : 0.8, stems = files.map(() => ({ parts: [] as Blob[], crc: 0 }));
  /** Sound that waits for the gain, which only the last sample decides. It lies outside of the memory of the page where the browser can do that. */
  const waiting: { stem: number; at: number; body: Blob }[] = [];
  let peak = 0;
  const add = (stem: number, bytes: Uint8Array<ArrayBuffer>) => { const s = stems[stem]; s.crc = crc32(bytes, s.crc); s.parts.push(new Blob([bytes])); };
  // Files that are mixed again must not have the same noise.
  const write = (stem: number, channels: Float32Array[], at: number, gain: number) => add(stem, wavSamples(channels, at, options, gain, 2 * stem));
  await source({
    begin(frames) {
      const size = files.length * (headerSize(options.bitDepth) + frames * 2 * options.bitDepth / 8);
      if (size > MOST) throw new RangeError(`the files would have ${(size / 2 ** 30).toFixed(1)} GB, and a ZIP holds 4 GB. Choose fewer tracks or a lower bit depth`);
      stems.forEach((_, i) => add(i, wavHeader({ sampleRate, channels: 2, frames, bitDepth: options.bitDepth })));
    },
    block(stem, channels, at) {
      if (direct) { write(stem, channels, at, 1); return; }
      for (const c of channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
      waiting.push({ stem, at, body: new Blob(channels.map((c) => new Float32Array(c))) });
    },
    progress: (done) => onProgress(done * share),
  });
  const gain = gainFor(peak, normalize);
  for (const [i, { stem, at, body }] of waiting.entries()) {
    const all = new Float32Array(await body.arrayBuffer());
    write(stem, [all.subarray(0, all.length / 2), all.subarray(all.length / 2)], at, gain);
    onProgress(share + (1 - share) * (i + 1) / waiting.length);
  }
  return pack(files.map((path, i) => ({ path, body: new Blob(stems[i].parts), crc: stems[i].crc })));
}

/** The channels that can be written, in the order of the song. */
export const stemChannels = ({ song }: Pick<Made, "song">) => song.channels.filter((c) => c.kind !== "master").map(({ name, kind }) => ({ name, kind }));
/** What the first `render` with `tracks` says, or else everything but the groups, whose sound is in their tracks already. */
export function stemSettings(made: Pick<Made, "song">): Render & { channels: string[] } {
  const { song } = made, found = song.renders.find((r) => r.channels), all = stemChannels(made);
  if (found) { const named = new Set(found.channels); return { ...found, channels: all.filter((c) => named.has(c.name)).map((c) => c.name) }; }
  return { name: "Stems", sampleRate: song.sampleRate, bitDepth: song.bitDepth, normalize: "off", dither: "tpdf", ditherSeed: 0, deterministic: false, tailLimit: 10, tap: "post_fader", channels: all.filter((c) => c.kind !== "group").map((c) => c.name) };
}
