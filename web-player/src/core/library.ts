// What the browser keeps: songs, shared modules, settings and earlier texts of songs.
import type { Measured } from "../../../engine/host/remote.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { importsOf, pluginIn, renameImport } from "../edit/definitions.ts";
import { putSong } from "../edit/settings.ts";
import { patch } from "../edit/text.ts";
import { songSetting } from "../edit/tree.ts";
import type { Database, Row, Table } from "./database.ts";

/** A song or a shared module. `rev` counts what was written, so that two tabs do not overwrite each other. */
export interface Kept extends Row { text: string; made: number; changed: number; rev: number; /** When it went to the trash. */ gone?: number }
export type SongRow = Kept;
export interface ModuleRow extends Kept { /** The path of the import: `riffs.soraoto`. */ name: string }
/** An audio file in the folder of a song. `path` is what the song writes: `audio/verse.wv`. */
export interface AssetRow extends Row { song: string; path: string; sha256: string; size: number; sampleRate: number; channels: number; frames: number; changed: number; /** When it came to the other devices. Missing while only this one has it. */ at?: number }
export const assetId = ({ song, path, sha256 }: Pick<AssetRow, "song" | "path" | "sha256">) => `${song}/${path}/${sha256}`;
export interface VersionRow extends Row { song: string; text: string; at: number; name?: string }
/** They go to other devices, too. */
export interface Settings { start: "welcome" | "last"; view: "sections" | "mixer" | "definitions" | "song"; size: string; names: boolean; follow: boolean; details: boolean; length: string; cell: string; jump: boolean; scale: boolean; others: boolean; strength: boolean; tones: boolean; theme: "dark" | "light" | "system" }
/** What the pointer does with the words and the pitch of notes. */
export type Tool = "arrow" | "pencil" | "scissors" | "pitch" | "eraser";
/** They stay on this device. */
export interface Device { last?: string; /** The version of the app that was here last. */ version?: string; explorer: boolean; /** What the list on the left shows. */ shows: "project" | "plugins"; source: boolean; /** The editors below the table. */ dock: boolean; /** The volumes below the table of the sections. */ volumes: boolean; /** The column of the chords shows them. Otherwise it only says where there are some. */ chords: boolean; /** The table of the sections, or the song from left to right. */ arrange: "table" | "timeline"; /** Pixels of a quarter note in the timeline, or 0 for the whole song. */ timeZoom: number; top: number; code: number; listen: boolean; /** The sound that chords are heard with, and the track that a song has for it instead, by the id of the song. */ chordSound: string; chordTracks: Record<string, string>; click: boolean; countIn: boolean; volume: number; /** Where and how it is heard. */ sink: string; latency: "interactive" | "balanced" | "playback"; limit: number; /** Seconds of made voices to have before a song plays, or 0 to leave it to the engine. */ buffer: number; /** What the last measuring of the line to the sound server found. */ line: (Measured & { at: number }) | null; /** The keyboard: its id, `all`, or nothing. */ midi: string; /** The input that records, "" for the usual one, and what was chosen for each. */ input: string; inputs: Record<string, { picks: number[]; monitor: boolean }>; /** Milliseconds that a recording comes late, by input and output. */ lates: Record<string, number>; /** The piano roll shows words and pitch, with these tools. */ singing: boolean; tool: Tool; /** The words under every screen, and how they are shown. */ words: boolean; wordsShape: "flow" | "pair"; ruby: boolean; singers: boolean; effects: boolean; sync: boolean; /** The address of the connected account. */ mail: string; syncSongs: boolean; /** What the user added to `Plugins`. */ syncPlugins: boolean; syncSettings: boolean; /** How the other devices of the user reach the same sound servers. */ syncServers: boolean; synced: number }
export const FIRST: Settings = { start: "welcome", view: "sections", size: "13", names: true, follow: true, details: true, length: "1/8", cell: "x", jump: true, scale: true, others: false, strength: true, tones: true, theme: "dark" };
const DEVICE: Device = { explorer: true, shows: "project", source: false, dock: true, volumes: true, chords: true, arrange: "table", timeZoom: 12, top: 46, code: 380, listen: true, chordSound: "SoraotoSynth.concert_grand", chordTracks: {}, click: false, countIn: false, volume: 0.6, sink: "", latency: "balanced", limit: 0, buffer: 0, line: null, midi: "", input: "", inputs: {}, lates: {}, singing: false, tool: "arrow", words: false, wordsShape: "flow", ruby: true, singers: true, effects: true, sync: false, mail: "", syncSongs: true, syncPlugins: false, syncSettings: true, syncServers: true, synced: 0 };
interface SettingsRow<T> extends Row { values: T; changed: number }

/** Earlier texts of one song that have no name: the newest ones, and before them the last one of each day. */
const VERSIONS = 50, DAYS = 30;
export const newId = () => crypto.randomUUID();
const titles = new WeakMap<Kept, { text: string; title: string }>();
/** The title that the text has. */
export function titleOf(row: Kept): string {
  let known = titles.get(row);
  if (known?.text !== row.text) { const v = songSetting(parse(row.text).file, "title")?.value; titles.set(row, (known = { text: row.text, title: v?.kind === "string" ? v.value : "" })); }
  return known!.title;
}
export const retitled = (text: string, title: string) => patch(text, putSong(text, parse(text).file, "title", JSON.stringify(title)));
/** The first free one of `Name`, `Name 2`, `Name 3` … */
export function unused(name: string, taken: Iterable<string>, join = (name: string, n: number) => `${name} ${n}`) { const all = new Set([...taken].map((t) => t.normalize("NFC").toLowerCase())); let next = name, n = 2; while (all.has(next.normalize("NFC").toLowerCase())) next = join(name, n++); return next; }
const numbered = (name: string, n: number) => name.replace(/(\.soraoto)?$/, `-${n}$1`);

export interface Shelf { songs: readonly SongRow[]; modules: readonly ModuleRow[]; assets: readonly AssetRow[]; settings: Settings; device: Device; /** False when this browser keeps nothing. */ safe: boolean; /** The browser lost what it kept. */ emptied: boolean }
export type What = "songs" | "modules" | "assets" | "settings";
export interface Channel { postMessage(message: unknown): void; onmessage: ((event: { data: any }) => void) | null }

export class Library {
  #db: Database;
  #channel: Channel | undefined;
  #listeners = new Set<(shelf: Shelf, what?: What, id?: string, far?: boolean) => void>();
  #shelf: Shelf;
  #opened: Promise<void> | undefined;
  /** `channel` joins the tabs of this browser. */
  constructor(db: Database, { safe = true, channel }: { safe?: boolean; channel?: Channel } = {}) {
    this.#db = db;
    this.#channel = channel;
    this.#shelf = { songs: [], modules: [], assets: [], settings: FIRST, device: DEVICE, safe, emptied: false };
    if (channel) channel.onmessage = ({ data }) => void this.#reload(data.table, data.id);
  }
  get shelf() { return this.#shelf; }
  get database() { return this.#db; }
  /** `far` says that another tab or another device made the change. */
  listen(listener: (shelf: Shelf, what?: What, id?: string, far?: boolean) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #set(change: Partial<Shelf>, what?: What, id?: string, far = false) { this.#shelf = { ...this.#shelf, ...change }; this.#listeners.forEach((f) => f(this.#shelf, what, id, far)); }
  #tell(table: Table, id: string) { this.#channel?.postMessage({ table, id }); }

  /** Reads what is kept, once. */
  open() { return (this.#opened ??= this.#read()); }
  async #read() {
    const db = this.#db, [songs, modules, assets, shared, device] = await Promise.all([db.all<SongRow>("songs"), db.all<ModuleRow>("modules"), db.all<AssetRow>("assets"), db.get<SettingsRow<Settings>>("settings", "shared"), db.get<SettingsRow<Device>>("settings", "device")]);
    this.#set({ songs, modules, assets, settings: { ...FIRST, ...shared?.values }, device: { ...DEVICE, ...device?.values } });
  }
  /** Tells that the browser lost what it kept. */
  lost() { this.#set({ emptied: true }); }
  async #reload(table: Table, id: string) {
    if (table === "settings") { const row = await this.#db.get<SettingsRow<Settings>>("settings", "shared"); if (row) this.#set({ settings: { ...FIRST, ...row.values } }, "settings", undefined, true); return; }
    if (table !== "songs" && table !== "modules" && table !== "assets") return;
    this.#place(table, id, await this.#db.get(table, id), true);
  }
  /** Shows a row as it is kept now, or without it. */
  #place(table: "songs" | "modules" | "assets", id: string, row: Row | undefined, far = false) {
    const list = this.#shelf[table] as readonly Row[], at = list.findIndex((r) => r.id === id), next = row ? (at < 0 ? [...list, row] : list.map((r) => (r.id === id ? row : r))) : list.filter((r) => r.id !== id);
    this.#set({ [table]: next } as Partial<Shelf>, table, id, far);
  }

  song(id: string) { return this.#shelf.songs.find((s) => s.id === id); }
  module(name: string) { return this.#shelf.modules.find((m) => m.name === name && !m.gone); }

  /** Keeps a new text. When another tab wrote in between, this text becomes another file, which comes back. */
  async write<T extends Kept>(table: "songs" | "modules", row: T, text = row.text): Promise<T> {
    const next = { ...row, text, changed: Date.now(), rev: row.rev + 1 };
    if (await this.#db.swap(table, next, row.rev || undefined)) { this.#place(table, next.id, next); this.#tell(table, next.id); return next; }
    const other = await this.#db.get<T>(table, row.id);
    if (other?.text === text) { this.#place(table, row.id, other); return other; }
    this.#place(table, row.id, other);
    return table === "songs" ? await this.addSong(retitled(text, this.freeTitle(titleOf(next))), next.made, next.id) as T : await this.addModule((next as unknown as ModuleRow).name, text) as unknown as T;
  }
  freeTitle(title: string, not?: string) { return unused(title, this.#shelf.songs.filter((s) => !s.gone && s.id !== not).map(titleOf)); }
  freeModule(name: string, not?: string) { return unused(/\.soraoto$/.test(name) ? name : `${name}.soraoto`, this.#shelf.modules.filter((m) => m.id !== not).map((m) => m.name), numbered); }
  /** A row that is not kept yet. `write` keeps it. */
  draft(text: string, made = Date.now()): SongRow { return { id: newId(), text, made, changed: made, rev: 0 }; }
  /** `like` brings the audio files of the new song, or is a song whose audio files the new one has too. With `older` they are those before another device brought its own. */
  async addSong(text: string, made?: number, like?: string | ((song: string) => Promise<void>), older = false) {
    const row = this.draft(text, made), files = typeof like !== "string" ? [] : this.assetsOf(like, older);
    if (typeof like === "function") await like(row.id);
    for (const { id: _, at: __, ...a } of files) await this.putAsset({ ...a, song: row.id });
    return this.write("songs", row);
  }
  addModule(name: string, text = "") { return this.write<ModuleRow>("modules", { ...this.draft(text), name: this.freeModule(name) }); }

  async #mark<T extends Kept>(table: "songs" | "modules", row: T, change: Partial<T>) {
    const next = { ...row, ...change, changed: Date.now(), rev: row.rev + 1 };
    if (next.gone === undefined) delete next.gone;
    if (!await this.#db.swap(table, next, row.rev)) { await this.#reload(table, row.id); return; }
    this.#place(table, row.id, next);
    this.#tell(table, row.id);
  }
  trash(table: "songs" | "modules", row: Kept) { return this.#mark(table, row, { gone: Date.now() }); }
  async restore(table: "songs" | "modules", row: Kept) {
    // Another module may have the name now.
    await this.#mark<Kept>(table, row, { gone: undefined, ...(table === "modules" && { name: this.freeModule((row as ModuleRow).name, row.id) }) });
  }

  // Audio files
  /** Two devices may have brought other contents under one path. Every device then takes the one that came last. */
  assetsOf(song: string, older = false): AssetRow[] {
    const out = new Map<string, AssetRow>(), time = (a: AssetRow) => a.at ?? Infinity;
    for (const a of this.#shelf.assets) if (a.song === song) { const other = out.get(a.path); if (!other || (time(a) - time(other) || (a.id < other.id ? -1 : 1)) > 0 !== older) out.set(a.path, a); }
    return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
  }
  asset(song: string, path: string) { const p = path.normalize("NFC"); return this.assetsOf(song).find((a) => a.path === p); }
  async putAsset(a: Omit<AssetRow, "id">, far = false): Promise<AssetRow> { const row = { ...a, id: assetId(a) }; await this.#db.put("assets", row); this.#place("assets", row.id, row, far); this.#tell("assets", row.id); return row; }
  async dropAsset(row: Row, far = false) { await this.#db.delete("assets", row.id); this.#place("assets", row.id, undefined, far); this.#tell("assets", row.id); }
  /** For good. */
  async erase(table: "songs" | "modules", row: Kept) {
    await this.#db.delete(table, row.id);
    for (const v of await this.versions(row.id)) await this.#db.delete("versions", v.id);
    for (const a of this.#shelf.assets.filter((a) => a.song === row.id)) await this.dropAsset(a);
    // Where its recordings began.
    await this.#db.drop("recordings", `file:${row.id}/`);
    this.#place(table, row.id, undefined);
    this.#tell(table, row.id);
  }

  /** The songs that import a module. */
  users(name: string) { return this.#shelf.songs.filter((s) => !s.gone && importsOf(parse(s.text).file).some((i) => i.file.value === name)); }
  /** The songs that import an installed plugin. */
  usersOf(plugin: string, songs: readonly SongRow[] = this.#shelf.songs) { return songs.filter((s) => !s.gone && s.text.includes(plugin) && parse(s.text).file.items.some((i) => i.kind === "import" && pluginIn(i) === plugin)); }
  /** Another name for a module, in the imports of all songs and modules, too. The page itself writes the ones that `open` tells. */
  async renameModule(row: ModuleRow, name: string, open: (id: string) => boolean = () => false) {
    const from = row.name, to = this.freeModule(name, row.id);
    await this.#mark("modules", row, { name: to });
    await this.renameImports(from, to, open);
    return to;
  }
  async renameImports(from: string, to: string, open: (id: string) => boolean = () => false) {
    for (const table of ["songs", "modules"] as const) for (const r of this.#shelf[table]) { if (open(r.id)) continue; const changes = renameImport(parse(r.text).file, from, to); if (changes.length) await this.write(table, r, patch(r.text, changes)); }
  }

  // Settings
  async set(change: Partial<Settings>) { const values = { ...this.#shelf.settings, ...change }; this.#set({ settings: values }, "settings"); await this.#db.put("settings", { id: "shared", values, changed: Date.now() } as SettingsRow<Settings>); this.#tell("settings", "shared"); }
  async setDevice(change: Partial<Device>) { const values = { ...this.#shelf.device, ...change }; this.#set({ device: values }); await this.#db.put("settings", { id: "device", values, changed: Date.now() } as SettingsRow<Device>); }
  settingsRow() { return this.#db.get<SettingsRow<Settings>>("settings", "shared"); }

  // Earlier texts
  async versions(song: string) { return (await this.#db.all<VersionRow>("versions")).filter((v) => v.song === song).sort((a, b) => b.at - a.at); }
  async keepVersion(song: string, text: string, name?: string, now = Date.now()) {
    const list = await this.versions(song);
    if (!name && list[0]?.text === text) return;
    await this.#db.put("versions", { id: newId(), song, text, at: now, ...(name && { name }) } as VersionRow);
    const auto = list.filter((v) => !v.name), recent = VERSIONS - (name ? 0 : 1), day = (v: VersionRow) => new Date(v.at).toDateString();
    for (const [i, v] of auto.entries()) if (i >= recent && (day(auto[i - 1]) === day(v) || now - v.at > DAYS * 86_400_000)) await this.#db.delete("versions", v.id);
  }
  dropVersion(id: string) { return this.#db.delete("versions", id); }

  // What another device wrote
  /** False when the row is not the one that `rev` tells any more. */
  async swap(table: "songs" | "modules", row: Kept, rev: number | undefined) { if (!await this.#db.swap(table, row, rev)) { await this.#reload(table, row.id); return false; } this.#place(table, row.id, row, true); this.#tell(table, row.id); return true; }
  async takeSettings(row: { values: Settings; changed: number }) { await this.#db.put("settings", { id: "shared", ...row } as SettingsRow<Settings>); this.#set({ settings: { ...FIRST, ...row.values } }, "settings", undefined, true); this.#tell("settings", "shared"); }
}
