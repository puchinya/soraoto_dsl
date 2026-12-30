// The bodies of files, each kept once under the SHA-256 of its content (spec §70.6), and the files of the user for each plugin.
import type { SlotFiles } from "../../../../engine/compiler/state.ts";
import type { Database, Row } from "../database.ts";
import type { Channel } from "../library.ts";
import { Sha256 } from "./sha256.ts";

interface BodyRow extends Row { body: Blob | ArrayBuffer; added: number }
/** `home` is the folder of a plugin, as `homeOf` names it. `path` is a place for files and a name like `models/voice.bin`, or `presets/Warm.soraotopreset`. */
export interface Resource extends Row { home: string; path: string; size: number; sha256: string; changed: number }
export interface Body { sha256: string; size: number }
/** A file that a song names and that is not here. `other`: the place has a file with this name and another content. */
export interface Missing { slot?: string; name: string; sha256: string; other?: boolean }
/** `plugins`: what is installed. `standard`: the plugins of the player. `resources`: files of the user. `bodies`: contents came. */
export type Told = "plugins" | "standard" | "resources" | "bodies";
/** Bodies that nothing names any more stay this long, for an open tab or a step back. */
const REST = 7 * 86_400_000, PART = 4 << 20;
/** Left free when a file is added, so that songs can still be kept. */
const SPARE = 32 << 20;
/** What a plugin may keep without a question in the places that it writes itself. */
export const MOST_WRITTEN = 512 << 20;
export const PRESETS = "presets";
export const presetPath = (name: string) => `${PRESETS}/${name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_")}.soraotopreset`;
export const nameOfPreset = (r: Resource) => r.path.slice(PRESETS.length + 1).replace(/\.soraotopreset$/, "");
/** Hash of a content that is read in parts. */
export async function hashOf(file: Blob, onProgress?: (share: number) => void) {
  const hash = new Sha256(), total = Math.max(1, file.size);
  onProgress?.(0);
  for (let at = 0; at < file.size; at += PART) {
    hash.add(new Uint8Array(await file.slice(at, at + PART).arrayBuffer()));
    onProgress?.(Math.min(1, (at + PART) / total));
  }
  onProgress?.(1);
  return hash.hex();
}

/** Adds a file of the user to a place of a plugin, when the plugin takes it there. */
export async function addToSlot(bodies: Shelf, home: string, s: { id: string; name: string; extensions: string[]; max_bytes: number; max_count: number }, name: string, body: Blob, onProgress?: (share: number) => void) {
  const have = await bodies.resources(home, s.id);
  if (!s.extensions.includes(name.split(".").at(-1)!.toLowerCase())) throw new Error(`${name}: only ${s.extensions.map((e) => `.${e}`).join(", ")}`);
  if (/[\\/:\p{Cc}]/u.test(name) || name.length > 200) throw new Error(`${name}: this cannot be the name of a file`);
  if (body.size > s.max_bytes) throw new Error(`${name}: more than ${s.max_bytes} bytes`);
  if (!have.some((r) => r.path === `${s.id}/${name}`) && have.length >= s.max_count) throw new Error(`${s.name}: at most ${s.max_count}`);
  return bodies.keep(home, `${s.id}/${name}`, body, onProgress);
}

/** What the screens and the lists need of files. The files of a sound server are not in the browser and have it too. */
export type Shelf = Pick<Bodies, "resources" | "all" | "get" | "need" | "bytes" | "put" | "keep" | "drop" | "rename" | "missing" | "listen" | "fits">;
export class Bodies {
  #db: Database;
  #room: () => Promise<number>;
  #channel: Channel | undefined;
  #listeners = new Set<(what: Told) => void>();
  /** How often a body was written. */
  writes = 0;
  /** Begins to get a content from another place. The page sets it. `came` tells when it is here. */
  far: (sha256: string) => void = () => {};
  /** `room` tells how many bytes the browser may still keep, and `channel` joins the tabs of this browser. */
  constructor(db: Database, { room = async () => Infinity, channel }: { room?: () => Promise<number>; channel?: Channel } = {}) {
    this.#db = db;
    this.#room = room;
    this.#channel = channel;
    if (channel) channel.onmessage = ({ data }) => this.#listeners.forEach((f) => f(data));
  }

  /** Refuses a file that the browser has no space for, before anything of it is written. */
  async fits(size: number) {
    const room = await this.#room();
    if (size > 1 << 20 && size + SPARE > room) throw new Error(`the browser has no space for ${(size / 1e6).toFixed(0)} MB (${Math.max(0, room / 1e6).toFixed(0)} MB free)`);
  }
  /** Keeps a file. It is read in parts, and written only when the same content is not there yet. */
  async put(file: Blob, onProgress?: (share: number) => void): Promise<Body> {
    const sha256 = await hashOf(file, onProgress ? (s) => onProgress(s * 0.95) : undefined);
    if (!await this.#db.get("bodies", sha256)) {
      await this.fits(file.size);
      const row = (body: Blob | ArrayBuffer): BodyRow => ({ id: sha256, body, added: Date.now() });
      this.writes++;
      // A private window of Safari keeps bytes but no files.
      try { await this.#db.put("bodies", row(file)); }
      catch (e) { if ((e as Error)?.name === "QuotaExceededError") throw e; await this.#db.put("bodies", row(await file.arrayBuffer())); }
    }
    onProgress?.(1);
    return { sha256, size: file.size };
  }
  /** The browser reads the content only when it is asked for a part of it. */
  async get(sha256: string): Promise<Blob | undefined> { const body = (await this.#db.get<BodyRow>("bodies", sha256))?.body; return body instanceof ArrayBuffer ? new Blob([body]) : body; }
  /** The same, and begins to get it when it is somewhere else. */
  async need(sha256: string): Promise<Blob | undefined> { const body = await this.get(sha256); if (!body) this.far(sha256); return body; }
  async bytes(sha256: string): Promise<Uint8Array> {
    const body = await this.need(sha256);
    if (!body) throw new Error("the file is missing");
    return new Uint8Array(await body.arrayBuffer());
  }
  /** Of a content that turned out to be broken. */
  forget(sha256: string) { return this.#db.delete("bodies", sha256); }

  listen(listener: (what: Told) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  tell(what: Told) { this.#listeners.forEach((f) => f(what)); this.#channel?.postMessage(what); }
  /** Tells that contents came from another device. */
  came() { this.tell("bodies"); }

  // The files of the user
  async all() { return (await this.#db.all<Resource>("resources")).sort((a, b) => a.id.localeCompare(b.id)); }
  async resources(home: string, folder: string) { return (await this.all()).filter((r) => r.home === home && r.path.startsWith(`${folder}/`)); }
  /** A file with the same path is replaced. */
  async keep(home: string, path: string, file: Blob, onProgress?: (share: number) => void): Promise<Resource> {
    const body = await this.put(file, onProgress), was = await this.#db.get<Resource>("resources", `${home}/${path}`);
    // The same file again is no change, and nothing goes to other devices.
    return was?.sha256 === body.sha256 ? was : this.take({ home, path, ...body, changed: Date.now() });
  }
  /** Writes a row alone. Its content may still be on another device. */
  async take(row: Omit<Resource, "id">): Promise<Resource> { const full = { ...row, id: `${row.home}/${row.path}` }; await this.#db.put("resources", full); this.tell("resources"); return full; }
  /** The content stays as it is. */
  async rename(row: Resource, path: string, home = row.home) {
    if (await this.#db.get("resources", `${home}/${path}`)) throw new Error(`${path} is there already`);
    const next = await this.take({ ...row, home, path, changed: Date.now() });
    await this.drop(row);
    return next;
  }
  async drop(row: Row) { await this.#db.delete("resources", row.id); this.tell("resources"); }
  /** What a song names and is not here. Every one of them begins to come when another device has it. */
  async missing(home: string, files: Record<string, string> = {}, slots: SlotFiles = {}): Promise<Missing[]> {
    const out: Missing[] = [], named: Missing[] = [...Object.entries(files).map(([name, sha256]) => ({ name, sha256 })), ...Object.entries(slots).flatMap(([slot, f]) => Object.entries(f).map(([name, sha256]) => ({ slot, name, sha256 })))];
    for (const m of named) {
      if (await this.need(m.sha256)) continue;
      const there = m.slot && await this.#db.get<Resource>("resources", `${home}/${m.slot}/${m.name}`);
      out.push({ ...m, ...(there && there.sha256 !== m.sha256 && { other: true }) });
    }
    return out;
  }

  /** Lets go of bodies that no song, no earlier text, no plugin and no resource names. */
  async clean(now = Date.now()) {
    const old = (await this.#db.all<BodyRow>("bodies")).filter((b) => now - b.added > REST);
    if (!old.length) return 0;
    const all = await this.all(), named = new Set([...all, ...await this.#db.all<Row & { sha256: string }>("assets"), ...(await this.#db.all<Row & { sha256: string; gone?: boolean }>("plugins")).filter((p) => !p.gone)].map((r) => r.sha256));
    for (const table of ["songs", "modules", "versions"] as const) for (const { text } of await this.#db.all<Row & { text: string }>(table)) for (const [, hash] of text.matchAll(/sha256:([0-9a-f]{64})/g)) named.add(hash);
    for (const r of all) if (r.path.startsWith(`${PRESETS}/`)) for (const hash of namedBy(new Uint8Array(await (await this.get(r.sha256))?.arrayBuffer() ?? []))) named.add(hash);
    const gone = old.filter((b) => !named.has(b.id));
    for (const b of gone) await this.forget(b.id);
    return gone.length;
  }
}
/** A preset has its hashes as plain text inside of its CBOR. */
export const namedBy = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes).match(/[0-9a-f]{64}/g) ?? [];
