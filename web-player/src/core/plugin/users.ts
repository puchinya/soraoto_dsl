// `.soraoto.user` of each song: what its screens keep for the user of this device (spec §70.11).
import { type Kept, readUser, renamePlace, writeUser } from "../../../../engine/ui/user.ts";
import type { Database, Row } from "../database.ts";

interface UserRow extends Row { text: string }
export class Users {
  #db: Database;
  #last: Promise<unknown> = Promise.resolve();
  constructor(db: Database) { this.#db = db; }
  async text(song: string) { return (await this.#db.get<UserRow>("users", song))?.text ?? ""; }
  /** Only what belongs to this place and this plugin. */
  async at(song: string, place: string, plugin: string) { return readUser(await this.text(song)).find((k) => k.place === place && k.plugin === plugin); }
  /** One after the other, as each one writes the whole text. */
  #change(song: string, f: (list: Kept[]) => Kept[]) {
    const next = this.#last.then(async () => { const was = await this.text(song), text = writeUser(f(readUser(was))); if (text !== was) await this.#db.put("users", { id: song, text } as UserRow); });
    this.#last = next.catch(() => {});
    return next;
  }
  put(song: string, kept: Kept) { return this.#change(song, (list) => [...list.filter((k) => k.place !== kept.place), { ...(list.find((k) => k.place === kept.place && k.plugin === kept.plugin)), ...kept }]); }
  rename(song: string, from: string, to: string) { return this.#change(song, (list) => renamePlace(list, from, to)); }
  /** Lets go of what belongs to songs that are gone for good. */
  async clean(songs: ReadonlySet<string>) { for (const r of await this.#db.all<UserRow>("users")) if (!songs.has(r.id)) await this.#db.delete("users", r.id); }
}
