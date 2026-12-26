// The functions of the Host that a plugin may import (spec §23.2), on one memory.

/** Status codes of the plugin ABI (spec §23.1). */
export const STATUS = { invalidArgument: -1, badState: -2, unsupported: -3, assetUnavailable: -8, cancelled: -10 } as const;
/** Whether a thread can get the memory of another one. A page without the headers for cross-origin isolation cannot give it. */
export const threaded = () => globalThis.crossOriginIsolated !== false && typeof SharedArrayBuffer !== "undefined";
/** Reads a part of a file at once. */
export interface Asset { size: number; read(offset: number, into: Uint8Array): number }
/** An asset whose bytes are there already. */
export const bytesAsset = (bytes: Uint8Array): Asset => ({ size: bytes.length, read(offset, into) { const part = bytes.subarray(offset, offset + into.length); into.set(part); return part.length; } });
/** Reads only the parts that somebody asks for. It works on a thread of a browser that may wait. */
export function blobAsset(blob: Blob): Asset {
  const reader = new (globalThis as any).FileReaderSync() as { readAsArrayBuffer(b: Blob): ArrayBuffer };
  return { size: blob.size, read(offset, into) { const part = new Uint8Array(reader.readAsArrayBuffer(blob.slice(offset, offset + into.length))); into.set(part); return part.length; } };
}
export const assetOf = (body: Uint8Array | Blob) => (body instanceof Blob ? blobAsset(body) : bytesAsset(body));

export interface Services {
  /** The file behind `asset://…` or `plugin://…`. */
  asset?(uri: string): Asset | undefined;
  log?(level: number, text: string): void;
  /** Tells how far a command is, from 0 to 1. False when the user does not want it any more. */
  progress?(share: number, title: string): boolean;
}

export const NAMES = ["log", "asset_open", "asset_size", "asset_read", "asset_close", "host_query", "system_time_ns", "host_request", "progress_begin", "progress_update", "progress_end"] as const;
/** What `host_capabilities` and `host_query` say. */
export const capabilities = (s: Services) => (s.progress ? ["progress"] : []);

/** Without services every function refuses, as on the threads that only make sound. */
export function hostFunctions(memory: WebAssembly.Memory, services: Services = {}): Record<(typeof NAMES)[number], (...args: any[]) => unknown> {
  const open = new Map<number, Asset>(), titles = new Map<bigint, string>();
  let last = 0;
  // A shared memory may not be decoded in place.
  const text = (at: number, length: number) => new TextDecoder().decode(new Uint8Array(memory.buffer, at >>> 0, length >>> 0).slice());
  return {
    log: (level, at, length) => services.log?.(level, text(at, length)),
    asset_open(at, length) {
      const asset = services.asset?.(text(at, length));
      if (!asset) return STATUS.assetUnavailable;
      open.set(++last, asset);
      return last;
    },
    asset_size: (handle) => BigInt(open.get(handle)?.size ?? STATUS.invalidArgument),
    asset_read(handle, offset: bigint, at, length) {
      const asset = open.get(handle);
      if (!asset || offset < 0n || length < 0) return STATUS.invalidArgument;
      return offset >= BigInt(asset.size) ? 0 : asset.read(Number(offset), new Uint8Array(memory.buffer, at >>> 0, Math.min(length, asset.size - Number(offset))));
    },
    asset_close: (handle) => { open.delete(handle); },
    host_query: (at, length) => Number(capabilities(services).includes(text(at, length))),
    system_time_ns: () => -1n,
    host_request: () => STATUS.unsupported,
    progress_begin(_kind, at, length) {
      if (!services.progress) return BigInt(STATUS.unsupported);
      const id = BigInt(++last), title = text(at, length);
      titles.set(id, title);
      return services.progress(0, title) ? id : BigInt(STATUS.cancelled);
    },
    progress_update(id: bigint, share: number) {
      const title = titles.get(id);
      if (title === undefined || !(share >= 0 && share <= 1)) return STATUS.invalidArgument;
      return services.progress!(share, title) ? 0 : STATUS.cancelled;
    },
    progress_end: (id: bigint) => (titles.delete(id) ? 0 : STATUS.invalidArgument),
  };
}
