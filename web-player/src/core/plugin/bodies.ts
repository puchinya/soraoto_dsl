// The bodies of files, each kept once under the SHA-256 of its content (spec §70.6), and the files of the user for each plugin.
import type { Database, Row } from "../database.ts";
import { Sha256 } from "./sha256.ts";

interface BodyRow extends Row { body: Blob | ArrayBuffer; added: number }
/** `path` is a place for files and a name like `models/voice.bin`, or `presets/Warm.soraotopreset`. */
export interface Resource extends Row { plugin: string; path: string; size: number; sha256: string; changed: number }
export interface Body { sha256: string; size: number }
/** Bodies that nothing names any more stay this long, for an open tab or a step back. */
const REST = 7 * 86_400_000, PART = 4 << 20;

export class Bodies {
  #db: Database;
  #listeners = new Set<() => void>();
  /** How often a body was written. */
  writes = 0;
  constructor(db: Database) { this.#db = db; }

  /** Keeps a file. It is read in parts, and written only when the same content is not there yet. */
  async put(file: Blob): Promise<Body> {
    const hash = new Sha256();
    for (let at = 0; at < file.size; at += PART) hash.add(new Uint8Array(await file.slice(at, at + PART).arrayBuffer()));
    const sha256 = hash.hex();
    if (!await this.#db.get("bodies", sha256)) {
      const row = (body: Blob | ArrayBuffer): BodyRow => ({ id: sha256, body, added: Date.now() });
      this.writes++;
      // A private window of Safari keeps bytes but no files.
      try { await this.#db.put("bodies", row(file)); }
      catch (e) { if ((e as Error)?.name === "QuotaExceededError") throw e; await this.#db.put("bodies", row(await file.arrayBuffer())); }
    }
    return { sha256, size: file.size };
  }
  /** The browser reads the content only when it is asked for a part of it. */
  async get(sha256: string): Promise<Blob | undefined> { const body = (await this.#db.get<BodyRow>("bodies", sha256))?.body; return body instanceof ArrayBuffer ? new Blob([body]) : body; }
  async bytes(sha256: string): Promise<Uint8Array> {
    const body = await this.get(sha256);
    if (!body) throw new Error("the file is missing");
    return new Uint8Array(await body.arrayBuffer());
  }

  listen(listener: () => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  /** Tells that contents came from another device. */
  came() { this.#listeners.forEach((f) => f()); }
  async resources(plugin: string, folder: string) { return (await this.#db.all<Resource>("resources")).filter((r) => r.plugin === plugin && r.path.startsWith(`${folder}/`)).sort((a, b) => a.path.localeCompare(b.path)); }
  /** A file with the same path is replaced. */
  async keep(plugin: string, path: string, file: Blob): Promise<Resource> {
    const body = await this.put(file), row: Resource = { id: `${plugin}/${path}`, plugin, path, ...body, changed: Date.now() };
    await this.#db.put("resources", row);
    this.#listeners.forEach((f) => f());
    return row;
  }
  async drop(row: Resource) { await this.#db.delete("resources", row.id); this.#listeners.forEach((f) => f()); }

  /** Lets go of bodies that no song, no earlier text and no resource names. */
  async clean(now = Date.now()) {
    const old = (await this.#db.all<BodyRow>("bodies")).filter((b) => now - b.added > REST);
    if (!old.length) return 0;
    const named = new Set((await this.#db.all<Resource>("resources")).map((r) => r.sha256));
    for (const table of ["songs", "modules", "sounds", "versions"] as const) for (const { text } of await this.#db.all<Row & { text: string }>(table)) for (const [, hash] of text.matchAll(/sha256:([0-9a-f]{64})/g)) named.add(hash);
    for (const r of await this.#db.all<Resource>("resources")) if (r.path.startsWith("presets/")) for (const hash of namedBy(await this.bytes(r.sha256).catch(() => new Uint8Array()))) named.add(hash);
    const gone = old.filter((b) => !named.has(b.id));
    for (const b of gone) await this.#db.delete("bodies", b.id);
    return gone.length;
  }
}
/** A preset has its hashes as plain text inside of its CBOR. */
const namedBy = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes).match(/[0-9a-f]{64}/g) ?? [];
