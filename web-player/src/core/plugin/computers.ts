// The computers of the user that this browser can reach from elsewhere (spec §71.9). Only how a new device comes in goes to the other devices of the user.
import { type Grant, type Registration, base64url, unbase } from "../../../../engine/host/link.ts";
import type { Database, Row } from "../database.ts";

/** `shared`: the registration goes to the other devices. `grant`: what this browser alone has. */
export interface Computer extends Row { room: string; name: string; key: Uint8Array; generation: number; shared: boolean; grant: Grant | null }
const PRE = "computer:", idOf = (room: string) => PRE + room;

export class Computers {
  #db: Database; #listeners = new Set<() => void>();
  constructor(db: Database) { this.#db = db; }
  listen(f: () => void) { this.#listeners.add(f); return () => { this.#listeners.delete(f); }; }
  #tell() { this.#listeners.forEach((f) => f()); }
  async all() { return (await this.#db.all<Computer>("settings")).filter((r) => r.id.startsWith(PRE)).sort((a, b) => a.name.localeCompare(b.name) || (a.room < b.room ? -1 : 1)); }
  async get(room: string) { return this.#db.get<Computer>("settings", idOf(room)); }
  async #put(c: Omit<Computer, "id">) { await this.#db.put("settings", { id: idOf(c.room), ...c } as Computer); this.#tell(); }
  /** What the server said to this browser. A grant is one for this browser. */
  async heard({ room, key, generation, name }: Registration, grant?: Grant | null) {
    const id = base64url(room), was = await this.get(id), next = { room: id, name, key, generation, shared: was?.shared ?? true, grant: grant ?? was?.grant ?? null };
    if (grant || !was || was.generation < generation || (was.generation === generation && was.name !== name)) await this.#put(next);
  }
  async forget(room: string) { await this.#db.delete("settings", idOf(room)); this.#tell(); }
  /** The server never took the grant. */
  async back(room: string, was: Computer | undefined) { if (was) await this.#put(was); else await this.forget(room); }

  // The other devices of the user

  /** Without the key of this browser, which must not leave it. */
  async shared() { return (await this.all()).filter((c) => c.shared).map((c) => ({ room: c.room, generation: c.generation, text: JSON.stringify([c.room, base64url(c.key), c.generation, c.name]) })); }
  async take(text: string) {
    const [room, key, generation, name] = JSON.parse(text) as unknown[];
    if (typeof room !== "string" || !/^[\w-]{43}$/.test(room) || typeof key !== "string" || !/^[\w-]{43}$/.test(key) || !Number.isSafeInteger(generation) || typeof name !== "string" || name.length > 200) throw new Error("not a computer");
    await this.#put({ room, name, key: unbase(key), generation: generation as number, shared: true, grant: (await this.get(room))?.grant ?? null });
  }
  /** Another device forgot it. This one keeps what it uses itself. */
  async left(text: string) { const c = await this.get((JSON.parse(text) as string[])[0]); if (c?.grant) await this.#put({ ...c, shared: false }); else if (c) await this.forget(c.room); }
}
