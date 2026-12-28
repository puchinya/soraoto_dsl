// The files of the audio exports. Whatever the format is, a writer takes the samples in order and gives the file.
import type { Normalize, Render } from "../../../engine/compiler/song.ts";
import { crcOf, pack } from "../../../engine/ui/archive.ts";
import type { Sound } from "./player.ts";
import { channelsOf, gainOf, quantize } from "./wav.ts";

export type FileFormat = Render["format"] | "opus";
/** Opus has one sample rate and no bit depth of its own, and takes floats. */
export const FORMATS: Record<FileFormat, { name: string; extension: string; type: string; depths: number[] }> = {
  wav: { name: "WAV", extension: "wav", type: "audio/wav", depths: [16, 24, 32] },
  flac: { name: "FLAC", extension: "flac", type: "audio/flac", depths: [16, 24] },
  wavpack: { name: "WavPack", extension: "wv", type: "audio/x-wavpack", depths: [16, 24, 32] },
  // Firefox on Linux renames an `audio/ogg` file to `.ogx`.
  opus: { name: "Opus", extension: "opus", type: "application/octet-stream", depths: [32] },
};
/** The one sample rate of Opus. */
export const OPUS_RATE = 48000;

/** Interleaved: integers of the bit depth, or floats when it is 32. */
export type Samples = Int32Array<ArrayBuffer> | Float32Array<ArrayBuffer>;
/** `frames` is the exact length. */
export interface WriterOptions { sampleRate: number; channels: number; bitDepth: number; frames: number; title: string }
/** The samples belong to the writer from then on. What goes wrong is told by `end`. */
export interface Writer { write(samples: Samples): Promise<void> | void; end(): Promise<Blob> }
export type OpenWriter = (format: FileFormat, options: WriterOptions) => Writer;

/** What the reader chooses on the screen for any export. */
export interface FileChoice { format: FileFormat; sampleRate: number; bitDepth: number; normalize: Normalize }
export type SoundOptions = Pick<Render, "normalize" | "dither" | "ditherSeed"> & { format: FileFormat; bitDepth: number };

const PIECE = 1 << 16;
/** Writes a sound that is there as a whole. */
export async function writeSong(sound: Sound, { format, title, ...options }: SoundOptions & { title: string }, open: OpenWriter): Promise<Blob> {
  const channels = channelsOf(sound), gain = gainOf(channels, options.normalize), writer = open(format, { sampleRate: sound.sampleRate, channels: channels.length, bitDepth: options.bitDepth, frames: sound.length, title });
  for (let at = 0; at < sound.length; at += PIECE) {
    const samples = quantize(channels.map((c) => c.subarray(at, Math.min(at + PIECE, sound.length))), at, options, gain);
    if (format === "opus") for (let i = 0; i < samples.length; i++) samples[i] = Math.max(-1, Math.min(1, samples[i]));
    await writer.write(samples);
  }
  return writer.end();
}

/** One file in a ZIP that makes it smaller. */
export async function zipped(path: string, body: Blob): Promise<Blob> {
  const [crc, small] = await Promise.all([crcOf(body), new Response(body.stream().pipeThrough(new CompressionStream("deflate-raw"))).blob()]);
  return pack([{ path, body: small, crc, size: body.size }]);
}
