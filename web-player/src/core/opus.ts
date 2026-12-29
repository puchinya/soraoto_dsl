// Ogg Opus (RFC 7845, RFC 3533): a royalty-free lossy format. Where the browser can encode the packets, this file writes the container.
import { BITRATE, type Writer, type WriterOptions } from "./formats.ts";

const RATE = 48000, CHUNK = RATE / 10;
const CRC = new Uint32Array(256);
for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; CRC[i] = r >>> 0; }
export function crc(bytes: Uint8Array) { let c = 0; for (const b of bytes) c = ((c << 8) ^ CRC[(c >>> 24) ^ b]) >>> 0; return c; }

/** `samples` is the length at 48 kHz. */
export interface Packet { data: Uint8Array; samples: number }

const text = (s: string) => new TextEncoder().encode(s);
function join(parts: Uint8Array[]) { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }

function page(packets: Uint8Array[], { granule, sequence, serial, first = false, last = false }: { granule: number; sequence: number; serial: number; first?: boolean; last?: boolean }) {
  const lacing: number[] = [];
  for (const p of packets) { for (let n = p.length; n >= 255; n -= 255) lacing.push(255); lacing.push(p.length % 255); }
  if (lacing.length > 255) throw new Error("Ogg page has too many segments");
  const head = new Uint8Array(27 + lacing.length), v = new DataView(head.buffer);
  head.set(text("OggS")); head[5] = (first ? 2 : 0) | (last ? 4 : 0); v.setBigUint64(6, BigInt(granule), true);
  v.setUint32(14, serial, true); v.setUint32(18, sequence, true); head[26] = lacing.length; head.set(lacing, 27);
  const out = join([head, ...packets]);
  new DataView(out.buffer).setUint32(22, crc(out), true);
  return out;
}
function opusHead(channels: number, preSkip: number) {
  const h = new Uint8Array(19), v = new DataView(h.buffer);
  h.set(text("OpusHead")); h[8] = 1; h[9] = channels; v.setUint16(10, preSkip, true); v.setUint32(12, RATE, true);
  return h;
}
function opusTags(tags: Record<string, string>) {
  const vendor = text("soraotoDSL"), comments = Object.entries(tags).map(([name, value]) => text(`${name}=${value}`)), size = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
  return join([text("OpusTags"), size(vendor.length), vendor, size(comments.length), ...comments.flatMap((c) => [size(c.length), c])]);
}

/** `frames` is the length of the source, so that the padding is trimmed. */
export function mux(packets: Packet[], { channels, preSkip, frames, tags = {}, serial = 1 }: { channels: number; preSkip: number; frames: number; tags?: Record<string, string>; serial?: number }) {
  const pages = [page([opusHead(channels, preSkip)], { granule: 0, sequence: 0, serial, first: true }), page([opusTags(tags)], { granule: 0, sequence: 1, serial })];
  const total = preSkip + frames;
  let at = 0, sequence = 2;
  for (let i = 0; i < packets.length && at < total;) {
    const group: Uint8Array[] = [];
    let segments = 0;
    while (i < packets.length && at < total && group.length < 50) {
      const p = packets[i], n = Math.floor(p.data.length / 255) + 1;
      if (segments + n > 255) break;
      segments += n; group.push(p.data); at += p.samples; i++;
    }
    if (!group.length) throw new Error("Opus packet is too large");
    const last = at >= total || i === packets.length;
    pages.push(page(group, { granule: Math.min(at, total), sequence: sequence++, serial, last }));
  }
  if (at < total) throw new Error("Opus stream is shorter than the audio");
  return join(pages);
}

const configOf = (channels: number, bitrate = BITRATE) => ({ codec: "opus", sampleRate: RATE, numberOfChannels: channels, bitrate });
/** Not every browser can. */
export const canEncodeOpus = async (channels: number) => typeof AudioEncoder !== "undefined" && !!(await AudioEncoder.isConfigSupported(configOf(channels)).catch(() => null))?.supported;

/** Encodes with the browser. */
export function opusWriter({ channels, frames, tags, bitrate }: WriterOptions): Writer {
  const packets: Packet[] = [];
  let head: Uint8Array | undefined, failure: Error | undefined, data = new Float32Array(CHUNK * channels), held = 0, sent = 0;
  const encoder = new AudioEncoder({
    error: (e) => { failure = e; },
    output(chunk, meta) {
      const d = meta?.decoderConfig?.description;
      if (d && !head) head = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer) : new Uint8Array(d.slice(0) as ArrayBuffer);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples: Math.round((chunk.duration || 20000) * RATE / 1e6) });
    },
  });
  encoder.configure(configOf(channels, bitrate));
  async function send() {
    if (failure) return;
    const audio = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: CHUNK, numberOfChannels: channels, timestamp: Math.round(sent / RATE * 1e6), data });
    encoder.encode(audio); audio.close();
    data = new Float32Array(CHUNK * channels); held = 0; sent += CHUNK;
    if (encoder.encodeQueueSize > 50) await new Promise((r) => encoder.addEventListener("dequeue", r, { once: true }));
  }
  return {
    async write(samples) {
      for (let i = 0; i < samples.length; i += channels) {
        for (let c = 0; c < channels; c++) data[c * CHUNK + held] = samples[i + c];
        if (++held === CHUNK) await send();
      }
    },
    async end() {
      try {
        // The padding pushes the encoder delay and the last partial packet out.
        while (!failure && sent < frames + CHUNK) await send();
        if (!failure) await encoder.flush();
        if (failure) throw failure;
      } finally { if (encoder.state !== "closed") encoder.close(); }
      const known = head && head.length >= 19 && new TextDecoder().decode(head.subarray(0, 8)) === "OpusHead";
      return new Blob([mux(packets, { channels, preSkip: known ? head![10] | head![11] << 8 : 312, frames, tags })]);
    },
  };
}
