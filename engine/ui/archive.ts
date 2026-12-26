// Unpacks the files that a plugin carries (spec §70.1).

export const MOST_BYTES = 64 << 20, MOST_FILES = 4096, MOST_RATIO = 200;
export type Files = Map<string, Uint8Array<ArrayBuffer>>;

/** The files of `soraoto.archive`, or none. */
export async function filesOf(module: WebAssembly.Module): Promise<Files> {
  const sections = WebAssembly.Module.customSections(module, "soraoto.archive");
  if (sections.length > 1) throw new TypeError("the plugin has more than one archive");
  return sections.length ? unpack(new Uint8Array(sections[0])) : new Map();
}

const FOLDERS = ["ui", "resources", "docs"];
/** Reads the archive of a plugin. */
export async function unpack(zip: Uint8Array<ArrayBuffer>): Promise<Files> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength), wrong = (what: string): never => { throw new TypeError(`the archive cannot be read: ${what}`); };
  try {
    let end = zip.length - 22;
    while (end >= 0 && !(view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === zip.length)) end--;
    if (end < 0) wrong("it is not a ZIP");
    const count = view.getUint16(end + 10, true), out: Files = new Map();
    if (count > MOST_FILES) wrong(`more than ${MOST_FILES} files`);
    let at = view.getUint32(end + 16, true), sum = 0;
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) wrong("its list is broken");
      const [flags, method] = [8, 10].map((n) => view.getUint16(at + n, true)), [crc, packed, size] = [16, 20, 24].map((n) => view.getUint32(at + n, true)), [name, extra, comment] = [28, 30, 32].map((n) => view.getUint16(at + n, true)), head = view.getUint32(at + 42, true);
      const path = new TextDecoder("utf-8", { fatal: true }).decode(zip.subarray(at + 46, at + 46 + name));
      at += 46 + name + extra + comment;
      if (path.endsWith("/")) { if (size) wrong(`${path} is a folder with content`); continue; }
      const parts = path.split("/");
      if (/[\\:\p{Cc}]/u.test(path) || parts.some((p) => !p || p === "." || p === "..") || parts.length < 2 || !FOLDERS.includes(parts[0])) wrong(`${path} does not belong in it`);
      if (out.has(path)) wrong(`${path} is there twice`);
      if (flags & 1 || (method !== 0 && method !== 8)) wrong(`${path} is packed in another way`);
      if ((sum += size) > MOST_BYTES || size > MOST_RATIO * Math.max(1, packed)) wrong(`${path} is too large`);
      if (view.getUint32(head, true) !== 0x04034b50) wrong(`${path} is missing`);
      const from = head + 30 + view.getUint16(head + 26, true) + view.getUint16(head + 28, true);
      if (from + packed > zip.length) wrong(`${path} is cut off`);
      const bytes = zip.slice(from, from + packed), content = method ? await inflate(bytes, size) : bytes;
      if (content.length !== size || crc32(content) !== crc) wrong(`${path} is broken`);
      out.set(path, content);
    }
    return out;
  } catch (e) { if (e instanceof RangeError) wrong("it is cut off"); throw e; }
}

/** Never makes more than `size` bytes, whatever the list of the ZIP says. */
async function inflate(bytes: Uint8Array<ArrayBuffer>, size: number) {
  const out = new Uint8Array(size), reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new TypeError("the archive cannot be read: its packing is broken"); });
    if (done) return out.subarray(0, at);
    if (at + value.length > size) { void reader.cancel(); throw new TypeError("the archive cannot be read: a file is larger than it says"); }
    out.set(value, at);
    at += value.length;
  }
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
/** `before` is that of the bytes which came first. */
export function crc32(bytes: Uint8Array, before = 0) {
  let c = ~before;
  for (const b of bytes) c = (c >>> 8) ^ TABLE[(c ^ b) & 255];
  return ~c >>> 0;
}

/** Makes a ZIP of files as they are. `crc` is known for a body that was read before. */
export function pack(files: Iterable<{ path: string; body: Blob; crc: number }>): Blob {
  const parts: (Blob | Uint8Array<ArrayBuffer>)[] = [], list: Uint8Array<ArrayBuffer>[] = [], u16 = (...v: number[]) => v.flatMap((n) => [n & 255, n >>> 8]), u32 = (...v: number[]) => v.flatMap((n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]);
  let at = 0, count = 0;
  for (const { path, body, crc } of files) {
    const name = new TextEncoder().encode(path), head = [...u16(20, 0x800, 0, 0, 0x21), ...u32(crc, body.size, body.size), ...u16(name.length, 0)];
    parts.push(Uint8Array.from([...u32(0x04034b50), ...head]), name, body);
    list.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...head, ...u16(0, 0, 0), ...u32(0, at)]), name);
    at += 30 + name.length + body.size;
    count++;
    if (at > 0xffffffff || count > 0xffff) throw new RangeError("the files are too large for a ZIP");
  }
  const size = list.reduce((n, b) => n + b.length, 0);
  return new Blob([...parts, ...list, Uint8Array.from([...u32(0x06054b50), ...u16(0, 0, count, count), ...u32(size, at), ...u16(0)])], { type: "application/zip" });
}

const PART = 4 << 20;
/** The number that `pack` needs, read in parts. */
export async function crcOf(body: Blob) { let c = 0; for (let at = 0; at < body.size; at += PART) c = crc32(new Uint8Array(await body.slice(at, at + PART).arrayBuffer()), c); return c; }
/** The files of a ZIP that the user gives. Their content stays where it is until someone reads it. */
export async function filesIn(zip: Blob): Promise<{ path: string; body: Blob }[]> {
  const wrong = (): never => { throw new TypeError("the ZIP cannot be read"); }, bytes = async (from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer());
  const start = Math.max(0, zip.size - 65_557), tail = await bytes(start, zip.size), out: { path: string; body: Blob }[] = [];
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) wrong();
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), from = tail.getUint32(end + 16, true), list = await bytes(from, from + size);
  try {
    for (let i = 0, at = 0; i < count; i++) {
      if (list.getUint32(at, true) !== 0x02014b50) wrong();
      const method = list.getUint16(at + 10, true), packed = list.getUint32(at + 20, true), length = list.getUint32(at + 24, true), [name, extra, comment] = [28, 30, 32].map((n) => list.getUint16(at + n, true)), head = list.getUint32(at + 42, true);
      const path = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, name)), own = await bytes(head, head + 30), body = head + 30 + own.getUint16(26, true) + own.getUint16(28, true), raw = zip.slice(body, body + packed);
      at += 46 + name + extra + comment;
      if (path.endsWith("/")) continue;
      if (method !== 0 && method !== 8) wrong();
      out.push({ path, body: method ? await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() : raw });
      if (out.at(-1)!.body.size !== length) wrong();
    }
  } catch (e) { if (e instanceof RangeError) wrong(); throw e; }
  return out;
}
