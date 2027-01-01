// Unpacks the files that a plugin carries (spec §70.1).

export const MOST_BYTES = 64 << 20, MOST_FILES = 4096, MOST_RATIO = 200;
export type Files = Map<string, Uint8Array<ArrayBuffer>>;

/** The files of `soraoto.archive`, or none. */
export async function filesOf(module: WebAssembly.Module): Promise<Files> {
  const sections = WebAssembly.Module.customSections(module, "soraoto.archive");
  if (sections.length > 1) throw new TypeError("the plugin has more than one archive");
  return sections.length ? unpack(new Uint8Array(sections[0])) : new Map();
}

/** The size of each file in the archive, without unpacking it. */
export function sizesOf(module: WebAssembly.Module): Map<string, number> {
  const [section] = WebAssembly.Module.customSections(module, "soraoto.archive"), out = new Map<string, number>();
  if (!section) return out;
  const zip = new Uint8Array(section), view = new DataView(section);
  try {
    let { at, count } = listAt(zip, view);
    for (; count > 0 && view.getUint32(at, true) === 0x02014b50; count--) {
      const [name, extra, comment] = [28, 30, 32].map((n) => view.getUint16(at + n, true));
      out.set(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + name)), view.getUint32(at + 24, true));
      at += 46 + name + extra + comment;
    }
  } catch { /* What comes after a broken place is not there. */ }
  return out;
}
/** Where the list of a ZIP begins, and how many files are in it. */
function listAt(zip: Uint8Array, view: DataView) {
  let end = zip.length - 22;
  while (end >= 0 && !(view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === zip.length)) end--;
  if (end < 0) throw new TypeError("the archive cannot be read: it is not a ZIP");
  return { count: view.getUint16(end + 10, true), at: view.getUint32(end + 16, true) };
}

const FOLDERS = ["ui", "resources", "docs"];
/** Reads the archive of a plugin. */
export async function unpack(zip: Uint8Array<ArrayBuffer>): Promise<Files> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength), wrong = (what: string): never => { throw new TypeError(`the archive cannot be read: ${what}`); };
  try {
    const { count, at: first } = listAt(zip, view), out: Files = new Map();
    if (count > MOST_FILES) wrong(`more than ${MOST_FILES} files`);
    let at = first, sum = 0;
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

/** Makes a ZIP of files as they are. `crc` is known for a body that was read before. A body with a `size` is compressed already, and that is its length before. */
export function pack(files: Iterable<{ path: string; body: Blob; crc: number; size?: number }>): Blob {
  const parts: (Blob | Uint8Array<ArrayBuffer>)[] = [], list: Uint8Array<ArrayBuffer>[] = [], u16 = (...v: number[]) => v.flatMap((n) => [n & 255, n >>> 8]), u32 = (...v: number[]) => v.flatMap((n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]);
  let at = 0, count = 0;
  for (const { path, body, crc, size } of files) {
    const name = new TextEncoder().encode(path), head = [...u16(20, 0x800, size === undefined ? 0 : 8, 0, 0x21), ...u32(crc, body.size, size ?? body.size), ...u16(name.length, 0)];
    parts.push(Uint8Array.from([...u32(0x04034b50), ...head]), name, body);
    list.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...head, ...u16(0, 0, 0), ...u32(0, at)]), name);
    at += 30 + name.length + body.size;
    count++;
    if (at > 0xffffffff || count > 0xffff) throw new RangeError("the files are too large for a ZIP");
  }
  const size = list.reduce((n, b) => n + b.length, 0);
  return new Blob([...parts, ...list, Uint8Array.from([...u32(0x06054b50), ...u16(0, 0, count, count), ...u32(size, at), ...u16(0)])], { type: "application/zip" });
}

const PART = 4 << 20, MOST_CODE = 256 << 20;
/** An entry in the list of a ZIP. */
interface Listed { path: string; flags: number; method: number; crc: number; packed: number; size: number; mode: number; raw(): Promise<Blob> }
/** The list of a ZIP that the user gives. Nothing else of it is read. */
async function listOf(zip: Blob): Promise<Listed[]> {
  const wrong = (): never => { throw new TypeError("the ZIP cannot be read"); }, bytes = async (from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer());
  const start = Math.max(0, zip.size - 65_557), tail = await bytes(start, zip.size), out: Listed[] = [];
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) wrong();
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), from = tail.getUint32(end + 16, true), list = await bytes(from, from + size);
  try {
    for (let i = 0, at = 0; i < count; i++) {
      if (list.getUint32(at, true) !== 0x02014b50) wrong();
      const [flags, method] = [8, 10].map((n) => list.getUint16(at + n, true)), [crc, packed, length] = [16, 20, 24].map((n) => list.getUint32(at + n, true)), [name, extra, comment] = [28, 30, 32].map((n) => list.getUint16(at + n, true)), head = list.getUint32(at + 42, true);
      const path = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, name));
      out.push({ path, flags, method, crc, packed, size: length, mode: list.getUint16(at + 40, true), async raw() {
        const own = await bytes(head, head + 30);
        if (own.byteLength < 30 || own.getUint32(0, true) !== 0x04034b50) wrong();
        const body = head + 30 + own.getUint16(26, true) + own.getUint16(28, true);
        if (body + packed > zip.size) wrong();
        return zip.slice(body, body + packed);
      } });
      at += 46 + name + extra + comment;
    }
  } catch (e) { if (e instanceof RangeError) wrong(); throw e; }
  return out;
}
/** Never makes more than `size` bytes. It goes on in small blobs, so that a large file needs neither one long stream into a blob nor its whole size in memory. */
async function inflated(raw: Blob, size: number): Promise<Blob> {
  const reader = raw.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), blobs: Blob[] = [];
  let sum = 0, parts: Uint8Array<ArrayBuffer>[] = [], held = 0;
  const keep = () => { blobs.push(new Blob(parts)); parts = []; held = 0; };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((sum += value.length) > size) { void reader.cancel().catch(() => {}); throw new TypeError("it is larger than it says"); }
    parts.push(value);
    if ((held += value.length) >= PART) keep();
  }
  keep();
  return new Blob(blobs);
}
const reasonOf = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** `resources` and `renderer` have the files of these folders by their path in them. */
export interface PluginPackage { code: Blob; resources: Map<string, Blob>; renderer: Map<string, Blob> }
/** Opens a `.soraotoplug` (spec §22.1). Its files stay where they are until someone reads them. */
export async function openPackage(zip: Blob): Promise<PluginPackage> {
  const wrong = (what: string): never => { throw new TypeError(`the package cannot be used: ${what}`); }, list = await listOf(zip), seen = new Set<string>(), resources = new Map<string, Blob>(), renderer = new Map<string, Blob>(), folders: Record<string, Map<string, Blob>> = { resources, renderer };
  let code: Blob | undefined;
  if (list.length > MOST_FILES) wrong(`more than ${MOST_FILES} files`);
  for (const f of list) {
    const parts = f.path.replace(/\/$/, "").split("/"), key = f.path.normalize("NFC");
    if (f.path.includes("\ufffd") || /[\\:\p{Cc}]/u.test(f.path) || parts.some((p) => !p || p === "." || p === "..")) wrong(`${JSON.stringify(f.path)} is not a good path`);
    if (f.path === "bundle.cbor") wrong("a bundle of plugins is not supported");
    if (seen.has(key)) wrong(`${f.path} is there twice`);
    seen.add(key);
    if ((f.mode & 0xf000) === 0xa000) wrong(`${f.path} is a link`);
    if (f.path.endsWith("/")) { if (f.size) wrong(`${f.path} is a folder with content`); continue; }
    if (f.path !== "plugin.wasm" && (!Object.hasOwn(folders, parts[0]) || parts.length < 2)) wrong(`${f.path} does not belong in it`);
    if (f.flags & 1 || (f.method !== 0 && f.method !== 8)) wrong(`${f.path} is packed in another way`);
    if (f.method ? f.size > MOST_RATIO * Math.max(1, f.packed) : f.size !== f.packed) wrong(`${f.path} has the wrong size`);
    if (f.path === "plugin.wasm" && f.size > MOST_CODE) wrong("the plugin is too large");
    const raw = await f.raw().catch((e) => wrong(`${f.path} is cut off (${reasonOf(e)})`)), body = f.method ? await inflated(raw, f.size).catch((e) => wrong(`${f.path} cannot be unpacked (${reasonOf(e)})`)) : raw;
    if (body.size !== f.size) wrong(`${f.path} is broken (${body.size} of ${f.size} bytes)`);
    if (f.path === "plugin.wasm") code = body; else folders[parts[0]].set(f.path.slice(parts[0].length + 1), body);
  }
  if (renderer.size && !renderer.has("main.js")) wrong("there is no renderer/main.js");
  return { code: code ?? wrong("there is no plugin.wasm"), resources, renderer };
}
/** Reads everything once and compares it with the sums. Gives the same package without compression, so that each file can be read in parts. */
export async function plainPackage(zip: Blob): Promise<Blob> {
  const sums = new Map((await listOf(zip)).map((f) => [f.path, f])), { code, ...folders } = await openPackage(zip), all = [{ path: "plugin.wasm", body: code }, ...Object.entries(folders).flatMap(([folder, files]) => [...files].map(([path, body]) => ({ path: `${folder}/${path}`, body })))], out: { path: string; body: Blob; crc: number }[] = [];
  for (const { path, body } of all) { const crc = await crcOf(body); if (crc !== sums.get(path)!.crc) throw new TypeError(`the package cannot be used: ${path} is broken`); out.push({ path, body, crc }); }
  return [...sums.values()].some((f) => f.method) ? pack(out) : zip;
}

/** The number that `pack` needs, read in parts. */
export async function crcOf(body: Blob) { let c = 0; for (let at = 0; at < body.size; at += PART) c = crc32(new Uint8Array(await body.slice(at, at + PART).arrayBuffer()), c); return c; }
/** The files of a ZIP that the user gives. Their content stays where it is until someone reads it. */
export async function filesIn(zip: Blob): Promise<{ path: string; body: Blob }[]> {
  const out: { path: string; body: Blob }[] = [], wrong = (): never => { throw new TypeError("the ZIP cannot be read"); };
  for (const f of await listOf(zip)) {
    if (f.path.endsWith("/")) continue;
    if (f.method !== 0 && f.method !== 8) wrong();
    const raw = await f.raw(), body = f.method ? await inflated(raw, f.size).catch(wrong) : raw;
    if (body.size !== f.size) wrong();
    out.push({ path: f.path, body });
  }
  return out;
}
