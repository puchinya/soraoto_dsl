// Keeps the songs, modules and settings of several devices the same, and what the user added to `Plugins`. Nothing that a person wrote is lost.
import { parse } from "../../../../engine/compiler/parser.ts";
import { renameImport } from "../../edit/definitions.ts";
import { SLOTS } from "../../edit/state.ts";
import { patch } from "../../edit/text.ts";
import type { Row } from "../database.ts";
import { type Bodies, PRESETS, type Resource } from "../plugin/bodies.ts";
import { type PluginRow, type Plugins, goodId } from "../plugin/plugins.ts";
import type { Computers } from "../plugin/computers.ts";
import { filesOfPreset } from "../plugin/presets.ts";
import { FIRST, type Kept, type Library, type AssetRow, type ModuleRow, type Settings, assetId, retitled, titleOf } from "../library.ts";
import { type Far, type FarAsset, type FarBody, type Item, type Kind, type Remote, RemoteError, type Trouble } from "./remote.ts";

/** What was the same on both sides the last time. */
interface Base extends Row { mark: string; file: string; version: string; /** The name that this app gave the file there, or empty after the user gave another. */ shown: string; /** Contents between these two may be from another device. */ check?: { known: string; ours: string } }
export type Mode = "off" | "again" | "syncing" | "offline" | "failed" | "waiting" | "synced";
export interface SyncState { mode: Mode; /** Keys like `song:id` that this device has to send. */ pending: ReadonlySet<string>; failed: ReadonlySet<string>; trouble: Trouble | null; at: number; /** Contents that come from another device now, by their SHA-256. */ coming: ReadonlySet<string> }
export interface Hooks {
  /** Writes what the editor has. */
  flush(): Promise<unknown>;
  /** Another device gave a module another name. */
  renamed(from: string, to: string): Promise<void>;
  /** The texts of two devices are both kept. */
  both(title: string): void;
  /** Only one tab works at a time. False when another one does. */
  alone(work: () => Promise<void>): Promise<boolean>;
  online(): boolean;
  log(event: string, values?: Record<string, unknown>): void;
}
/** A file that no song names stays there this long. */
const REST = 30 * 86_400_000;
/** Somebody changed the item while it was looked at. */
class Moved extends Error {}

/** Audio files have entries of their own among what was the same the last time. */
const ASSET = "asset:";
const keyOf = (i: { kind: Kind; id: string }) => `${i.kind}:${i.id}`, ORDER: Kind[] = ["module", "song", "plugin", "resource", "settings", "server"];
const text = (i: { kind: Kind }) => i.kind === "song" || i.kind === "module";
const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const markOf = (i: Item) => hash(JSON.stringify([i.text, i.name, i.gone]));
const shownOf = (i: Item) => (i.kind === "song" ? `${titleOf(i as unknown as Kept) || "Untitled"}.soraoto` : i.kind === "module" ? i.name : `${keyOf(i)}.json`);
/** A path can be longer than what Google Drive takes for an ID. */
const idOf = async (path: string) => (await hash(path)).slice(0, 32);
const hashesIn = (t: string) => [...t.matchAll(/sha256:([0-9a-f]{64})/g)].map((m) => m[1]);
/** The known settings with values of the right type, in one order. */
const clean = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(FIRST).map(([k, v]) => [k, typeof values?.[k] === typeof v ? values[k] : v])) as unknown as Settings;

export class Sync {
  #library: Library;
  #remote: Remote;
  #bodies: Bodies;
  #plugins: Plugins;
  #computers: Computers | undefined;
  /** Contents that somebody asked for here. The others wait on the other side. */
  #wanted = new Set<string>();
  /** The files that each preset names, by the hash of the preset. */
  #presets = new Map<string, string[]>();
  #hooks: Hooks;
  #state: SyncState = { mode: "off", pending: new Set(), failed: new Set(), trouble: null, at: 0, coming: this.#wanted };
  #listeners = new Set<(state: SyncState) => void>();
  #key = false;
  #running: Promise<void> | null = null;
  #trouble: Trouble | null = null;
  #failed = new Set<string>();
  #waits = 0;
  #account = false;
  /** Modules that came under a name that was taken here, for the songs that come with them. */
  #names = new Map<string, string>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #looking: ReturnType<typeof setTimeout> | undefined;

  constructor(library: Library, bodies: Bodies, plugins: Plugins, remote: Remote, hooks: Hooks, computers?: Computers) {
    this.#library = library;
    this.#remote = remote;
    this.#bodies = bodies;
    this.#plugins = plugins;
    this.#hooks = hooks;
    this.#computers = computers;
    const changed = () => {
      if (!this.on) return;
      clearTimeout(this.#looking);
      this.#looking = setTimeout(() => void this.look(), 200);
      if (!this.#running) this.#plan(2000);
    };
    library.listen((_, what) => { if (what) changed(); });
    bodies.listen((what) => { if (what === "plugins" || what === "resources") changed(); });
    computers?.listen(changed);
    bodies.far = (sha256) => { if (!this.on || !this.#kinds.has("resource") || this.#wanted.has(sha256)) return; this.#wanted = new Set([...this.#wanted, sha256]); this.#show(); this.soon(); };
  }
  /** Goes on at once, or right after the round that runs. */
  soon() { if (this.#running) void this.#running.then(() => this.#plan(0)); else this.#plan(0); }
  get state() { return this.#state; }
  listen(f: (state: SyncState) => void) { this.#listeners.add(f); return () => { this.#listeners.delete(f); }; }
  get on() { return this.#library.shelf.device.sync; }
  /** Whether there is a key now. */
  set key(has: boolean) { if (has && !this.#key) { this.#trouble = null; this.#waits = 0; this.#account = false; } this.#key = has; if (!has) clearTimeout(this.#timer); void this.look(); if (has && this.on) void this.run(); }
  get #kinds() { const d = this.#library.shelf.device, out = new Set<Kind>(); if (d.syncSongs) { out.add("song"); out.add("module"); } if (d.syncPlugins) { out.add("plugin"); out.add("resource"); } if (d.syncSettings) out.add("settings"); if (d.syncServers && this.#computers) out.add("server"); return out; }
  #plan(ms: number) { clearTimeout(this.#timer); if (this.on && this.#key) { this.#timer = setTimeout(() => void this.run(), ms); (this.#timer as { unref?(): void }).unref?.(); } }

  #show(pending: ReadonlySet<string> = this.#state.pending) {
    const mode: Mode = !this.on ? "off" : !this.#hooks.online() ? "offline" : !this.#key ? "again" : this.#running ? "syncing" : this.#trouble === "offline" ? "offline" : this.#trouble || this.#failed.size ? "failed" : pending.size ? "waiting" : "synced";
    this.#state = { mode, pending, failed: new Set(this.#failed), trouble: this.#trouble, at: this.#library.shelf.device.synced, coming: this.#wanted };
    this.#listeners.forEach((f) => f(this.#state));
  }
  /** Finds out what is not sent yet. */
  async look() {
    if (!this.on) { this.#show(new Set()); return; }
    const bases = await this.#bases(), pending = new Set<string>();
    for (const item of await this.#items()) { const b = bases.get(keyOf(item)); if (b ? b.mark !== await markOf(item) : !item.gone) pending.add(keyOf(item)); }
    const kinds = this.#kinds, here = new Set((await this.#items()).map(keyOf));
    for (const k of bases.keys()) if (kinds.has(k.split(":")[0] as Kind) && !here.has(k)) pending.add(k);
    // A song is there when its audio files are, too.
    if (kinds.has("song")) { const known = await this.#knownAssets(); for (const a of this.#library.shelf.assets) if (!known.has(a.id) && this.#live(a.song) && await this.#bodies.get(a.sha256)) pending.add(`song:${a.song}`); }
    this.#show(pending);
  }

  // This device
  #live(song: string) { const row = this.#library.song(song); return !!row && !row.gone; }
  /** The audio files that were the same on both sides, by their ID, with the file over there. */
  async #knownAssets() { return new Map((await this.#library.database.all<Row & { asset?: string }>("synced")).filter((b) => b.id.startsWith(ASSET)).map((b) => [b.id.slice(ASSET.length), b.asset!])); }

  async #bases() { return new Map((await this.#library.database.all<Base>("synced")).filter((b) => b.file).map((b) => [b.id, b])); }
  async #items(): Promise<Item[]> {
    const kinds = this.#kinds, { songs, modules } = this.#library.shelf, out: Item[] = [];
    if (kinds.has("module")) for (const m of modules) out.push({ kind: "module", id: m.id, name: m.name, text: m.text, made: m.made, changed: m.changed, gone: !!m.gone });
    if (kinds.has("song")) for (const s of songs) out.push({ kind: "song", id: s.id, name: "", text: s.text, made: s.made, changed: s.changed, gone: !!s.gone });
    // The plugins of the player come from its site, so they stay out of this.
    if (kinds.has("plugin")) for (const p of await this.#plugins.all()) if (p.origin === "user") out.push({ kind: "plugin", id: await idOf(p.plugin), name: "", text: JSON.stringify([p.plugin, p.name, p.vendor, p.version, p.kind, p.form, p.size, `sha256:${p.sha256}`, !!p.off, !!p.gone]), made: p.changed, changed: p.changed, gone: false });
    if (kinds.has("resource")) for (const r of await this.#bodies.all()) out.push({ kind: "resource", id: await idOf(r.id), name: "", text: JSON.stringify([r.home, r.path, r.size, `sha256:${r.sha256}`]), made: r.changed, changed: r.changed, gone: false });
    if (kinds.has("settings")) { const row = await this.#library.settingsRow(); if (row) out.push({ kind: "settings", id: "shared", name: "", text: JSON.stringify(clean(row.values as never)), made: row.changed, changed: row.changed, gone: false }); }
    // The one with the greater generation is the newer one. What this browser alone has stays here.
    if (kinds.has("server")) for (const c of await this.#computers!.shared()) out.push({ kind: "server", id: await idOf(c.room), name: "", text: c.text, made: c.generation, changed: c.generation, gone: false });
    return out;
  }
  #row(i: Item) { const { songs, modules } = this.#library.shelf; return (i.kind === "song" ? songs : modules).find((r) => r.id === i.id); }
  async #remember(key: string, base: Omit<Base, "id"> | null) { const db = this.#library.database; if (base) await db.put("synced", { id: key, ...base } as Base); else await db.delete("synced", key); }

  /** Puts what came into the browser. */
  async #take(f: Item, here?: Item) {
    const library = this.#library;
    if (f.kind === "settings") { await library.takeSettings({ values: clean(JSON.parse(f.text)), changed: f.changed }); return; }
    if (f.kind === "server") { await this.#computers!.take(f.text); return; }
    if (f.kind === "plugin") {
      const [plugin, name, vendor, version, kind, form, size, sum, off, gone] = JSON.parse(f.text) as unknown[], sha256 = hashesIn(String(sum))[0];
      if (!goodId(plugin) || ![name, vendor, version].every((v) => typeof v === "string") || !["instrument", "effect"].includes(kind as string) || !["wasm", "soraotoplug"].includes(form as string) || typeof size !== "number" || !sha256) throw new Error("not a plugin");
      await this.#plugins.take({ id: `user/${plugin}`, plugin, origin: "user", name, vendor, version, kind, form, size, sha256, ...(off === true && { off }), ...(gone === true && { gone }), changed: f.changed } as PluginRow);
      return;
    }
    if (f.kind === "resource") {
      const [home, path, size, sum] = JSON.parse(f.text) as unknown[], sha256 = hashesIn(String(sum))[0];
      if (typeof home !== "string" || !/^(?:standard|user|url|former):[\w.:-]{1,200}$/.test(home) || typeof path !== "string" || !/^[\w-]+\/[^\\/:\p{Cc}]+$/u.test(path) || typeof size !== "number" || !sha256) throw new Error("not a file of a plugin");
      await this.#bodies.take({ home, path, size, sha256, changed: f.changed });
      return;
    }
    const old = here && this.#row(here), row: Kept = { id: f.id, text: f.text, made: f.made, changed: f.changed, rev: (old?.rev ?? 0) + 1, ...(f.gone && { gone: old?.gone ?? f.changed }) };
    // An editor that is ahead writes first.
    if (here && old?.text !== here.text) throw new Moved();
    if (f.kind === "song") {
      if (!here) for (const [from, to] of this.#names) row.text = patch(row.text, renameImport(parse(row.text).file, from, to));
      if (!await library.swap("songs", row, old?.rev)) throw new Moved();
      return;
    }
    const was = (old as ModuleRow | undefined)?.name, taken = library.shelf.modules.find((m) => m.name === f.name && m.id !== f.id);
    // Of two modules with one name, every device gives the same one another name.
    if (taken && taken.id > f.id) {
      const to = library.freeModule(f.name);
      if (!await library.swap("modules", { ...taken, name: to, changed: Date.now(), rev: taken.rev + 1 } as ModuleRow, taken.rev)) throw new Moved();
      await this.#hooks.renamed(f.name, to);
    }
    const name = library.freeModule(f.name || "module", f.id);
    if (!await library.swap("modules", { ...row, name } as ModuleRow, old?.rev)) throw new Moved();
    if (was && was !== name) await this.#hooks.renamed(was, name);
    else if (!was && name !== f.name && !f.gone) this.#names.set(f.name, name);
  }
  /** Keeps a text of another device beside the one of this device. */
  async #keep(kind: Kind, text: string, name: string, like?: string) {
    const library = this.#library;
    if (kind === "module") { this.#hooks.both((await library.addModule(name, text)).name); return; }
    const title = library.freeTitle(titleOf({ text } as Kept) || "Untitled");
    await library.addSong(retitled(text, title), undefined, like, true);
    this.#hooks.both(title);
  }

  // One round

  /** Makes both sides the same. */
  run(): Promise<void> {
    if (!this.on || !this.#key || !this.#hooks.online()) return Promise.resolve();
    return (this.#running ??= (async () => {
      this.#show();
      try {
        await this.#hooks.flush();
        const alone = await this.#hooks.alone(() => this.#round());
        this.#trouble = null;
        this.#waits = 0;
        if (alone) await this.#library.setDevice({ synced: Date.now() });
      } catch (e) {
        this.#trouble = e instanceof RemoteError ? e.trouble : "other";
        this.#hooks.log("sync.failed", { trouble: this.#trouble, message: e instanceof Error ? e.message : String(e) });
        this.#waits++;
        if (this.#trouble === "key") this.#key = false;
      }
    })().finally(async () => {
      this.#running = null;
      await this.look();
      this.#plan(this.#trouble ? Math.min(300_000, 5000 * 2 ** (this.#waits - 1)) : this.#state.pending.size > this.#failed.size ? 2000 : 30_000);
    }));
  }
  async #round() {
    const remote = this.#remote, db = this.#library.database;
    if (!this.#account) {
      const { id: account, mail } = await remote.account(), known = await db.get<Row & { account: string }>("synced", "account");
      // With another account, or another project at Google, nothing was the same before.
      if (known?.account !== account) { for (const b of await db.all("synced")) await db.delete("synced", b.id); await db.put("synced", { id: "account", account } as Row); }
      if (this.on && this.#library.shelf.device.mail !== mail) await this.#library.setDevice({ mail });
      this.#account = true;
    }
    this.#names.clear();
    const kinds = this.#kinds, far = new Map<string, Far[]>();
    for (const f of await remote.list(kinds)) far.set(keyOf(f), [...(far.get(keyOf(f)) ?? []), f]);
    // The files of a song go before it, so that another device never waits for them.
    let trouble = await this.#sendBodies();
    if (kinds.has("song")) trouble = await this.#syncAssets(far) ?? trouble;
    const failed = new Set<string>(), keys = new Set([...(await this.#items()).map(keyOf), ...far.keys(), ...(await this.#bases()).keys()]);
    const kindOf = (k: string) => k.split(":")[0] as Kind;
    for (const key of [...keys].filter((k) => kinds.has(kindOf(k))).sort((a, b) => ORDER.indexOf(kindOf(a)) - ORDER.indexOf(kindOf(b)))) {
      try {
        const f = await this.#single(far.get(key) ?? []);
        for (let i = 0, now: Far | null | undefined = f; ; i++) {
          try { await this.#one(key, now ?? undefined); break; }
          catch (e) { if (!(e instanceof Moved) || i > 2) throw e; await this.#hooks.flush(); if (now) now = await remote.find(now.file); }
        }
      } catch (e) {
        if (e instanceof RemoteError && e.trouble !== "other" && e.trouble !== "denied") throw e;
        // The next round tries again.
        if (e instanceof Moved) continue;
        failed.add(key);
        this.#hooks.log("sync.item", { kind: kindOf(key), message: e instanceof Error ? e.message : String(e) });
      }
    }
    this.#failed = failed;
    if (kinds.has("song")) trouble = await this.#settle() ?? trouble;
    trouble = await this.#takeBodies(!failed.size) ?? trouble;
    // Everything else is done by now.
    if (trouble) throw trouble;
  }

  // The contents of files, each once under its hash

  /** What the items name. `now`: what every device gets. `later`: what comes when it is used. `songs`: what the texts of songs need. */
  async #named(all = false) {
    const now = new Set<string>(), later = new Set<string>(), songs = new Set<string>(), files = this.#kinds.has("resource");
    for (const i of await this.#items()) {
      if (i.kind === "settings" || i.kind === "server" || (i.gone && !all)) continue;
      if (text(i)) { for (const h of hashesIn(i.text.replace(SLOTS, ""))) { now.add(h); songs.add(h); } if (files) for (const t of i.text.match(SLOTS) ?? []) for (const h of hashesIn(t)) later.add(h); continue; }
      const [h] = hashesIn(i.text);
      if (i.kind !== "resource" || !(JSON.parse(i.text) as string[])[1].startsWith(`${PRESETS}/`)) { if (all || !(JSON.parse(i.text) as unknown[])[9]) later.add(h); continue; }
      now.add(h);
      let inside = this.#presets.get(h);
      if (!inside) { const preset = await this.#bodies.get(h); if (preset) this.#presets.set(h, (inside = filesOfPreset(new Uint8Array(await preset.arrayBuffer())))); }
      for (const x of inside ?? []) now.add(x);
    }
    return { now, later, songs };
  }
  /** Does the work for each and gives the first reason why one failed. Without a network it ends. */
  async #each<T>(list: Iterable<T>, work: (one: T) => Promise<unknown>) {
    let trouble: RemoteError | undefined;
    for (const one of list) try { await work(one); } catch (e) {
      const t = e instanceof RemoteError ? e : new RemoteError("other", e instanceof Error ? e.message : String(e));
      if (t.trouble === "key" || t.trouble === "offline") throw t;
      trouble ??= t;
    }
    return trouble;
  }
  async #sendBodies() {
    const { now, later, songs } = await this.#named(), there = new Set(this.#remote.bodies.map((b) => b.sha256)), db = this.#library.database, list = [...new Set([...now, ...later])].filter((h) => !there.has(h));
    let space: number | undefined;
    return this.#each(list, async (h) => {
      const body = await this.#bodies.get(h), id = `up:${h}`;
      if (!body) return;
      // A file that does not fit holds the smaller ones not up.
      if (body.size > (space ??= await this.#remote.space())) throw new RemoteError("full", `no space for ${body.size} bytes`);
      await this.#remote.sendBody(h, body, !songs.has(h), { place: (await db.get<Row & { place: string }>("synced", id))?.place, keep: (place) => db.put("synced", { id, place } as Row) });
      await db.delete("synced", id);
      space -= body.size;
    });
  }
  /** Audio files never change, so each is here, there or gone. */
  async #syncAssets(far: Map<string, Far[]>) {
    const library = this.#library, db = library.database, remote = this.#remote, known = await this.#knownAssets(), bases = await this.#bases(), here = new Map(library.shelf.assets.map((a) => [a.id, a])), there = new Map<string, FarAsset[]>();
    for (const f of remote.assets) there.set(assetId(f), [...(there.get(assetId(f)) ?? []), f]);
    const remember = (id: string, asset: string) => db.put("synced", { id: ASSET + id, asset } as Row), forget = (id: string) => db.delete("synced", ASSET + id);
    let space: number | undefined;
    return this.#each(new Set([...here.keys(), ...there.keys(), ...known.keys()]), async (id) => {
      const mine = here.get(id), all = there.get(id) ?? [], [live, ...more] = all.filter((f) => !f.gone).sort((a, b) => (a.created + a.file < b.created + b.file ? -1 : 1)), song = mine?.song ?? all[0]?.song ?? id.slice(0, id.indexOf("/")), files = far.get(`song:${song}`) ?? [], row = library.song(song);
      // In the trash, a song and its files rest together. One that is gone for good takes its files along.
      if (!row && bases.has(`song:${song}`)) { await forget(id); return; }
      if (row?.gone || (files.length ? files.every((f) => f.gone) : bases.has(`song:${song}`))) return;
      if (!row && !files.length) return;
      // Two devices have sent the same one.
      for (const f of more) await remote.removeAsset(f.file);
      if (live) {
        if (!mine && known.has(id)) { await remote.removeAsset(live.file); await forget(id); return; }
        const { file, created, gone: _, dropped: __, ...a } = live, at = Date.parse(created) || 0;
        if (mine?.at !== at) await library.putAsset({ changed: at, ...mine, ...a, at }, true);
        if (known.get(id) !== file) await remember(id, file);
        return;
      }
      if (!mine) { if (known.has(id)) await forget(id); return; }
      if (!row) return;
      const was = all.find((f) => f.file === known.get(id));
      // Without a word of the app, a person removed the file over there. What the song still uses goes there again.
      if (was && (was.dropped || !row.text.includes(JSON.stringify(mine.path).slice(1, -1)))) { await library.dropAsset(mine, true); await forget(id); return; }
      const body = await this.#bodies.get(mine.sha256), up = `up:${id}`;
      if (!body) return;
      if (body.size > (space ??= await remote.space())) throw new RemoteError("full", `no space for ${body.size} bytes`);
      const sent = await remote.sendAsset(mine, body, shownOf({ kind: "song", text: row.text } as Item), { place: (await db.get<Row & { place: string }>("synced", up))?.place, keep: (place) => db.put("synced", { id: up, place } as Row) });
      await db.delete("synced", up);
      space -= body.size;
      await remember(id, sent.file);
      const { id: _, ...now } = mine;
      await library.putAsset({ ...now, at: Date.parse(sent.created) || 0 }, true);
    });
  }
  /** Puts songs with audio files into their folders. */
  async #settle() {
    const songs = new Set(this.#remote.assets.map((a) => a.song)), bases = await this.#bases();
    for (const id of (await this.#knownAssets()).keys()) songs.add(id.slice(0, id.indexOf("/")));
    return this.#each(songs, async (id) => {
      const key = `song:${id}`, base = bases.get(key);
      if (!base || this.#settled.has(base.file) || !this.#live(id)) return;
      const file = await this.#remote.find(base.file);
      // Another device has just written it. The next round looks again.
      if (!file || file.version !== base.version) return;
      const moved = await this.#remote.settle(file);
      if (moved) await this.#remember(key, { ...base, version: moved.version });
      this.#settled.add(base.file);
    });
  }
  /** Files of songs that lie where they belong, as was seen since the start of the page. */
  #settled = new Set<string>();
  /** `whole`: every item of both sides is known here, so a content that none of them names can go. */
  async #takeBodies(whole: boolean) {
    const kinds = this.#kinds, kept = await this.#named(true), named = await this.#named(), seen = new Set<string>(), list = this.#remote.bodies.toSorted((a, b) => (a.created + a.file < b.created + b.file ? -1 : 1)), db = this.#library.database;
    const known = (f: FarBody) => kinds.has("song") && (!f.plugins || kinds.has("resource"));
    const each = async (f: FarBody, { now, later }: { now: Set<string>; later: Set<string> }) => {
      if (!now.has(f.sha256) && !(later.has(f.sha256) && this.#wanted.has(f.sha256))) return false;
      return fetched(f);
    };
    const fetched = async (f: Pick<FarBody, "file" | "sha256" | "size">) => {
      if (this.#wrong.has(f.file)) return false;
      if (await this.#bodies.get(f.sha256)) return true;
      // The parts and the whole are both here for a moment.
      await this.#bodies.fits(2 * f.size);
      const part = (n: number) => `part:${f.sha256}:${n}`;
      const { sha256 } = await this.#bodies.put(await this.#remote.readBody(f, { part: (n) => this.#bodies.get(part(n)), keep: (n, body) => db.put("bodies", { id: part(n), body, added: Date.now() } as Row) }));
      for (let n = 0; await db.get("bodies", part(n)); n++) await db.delete("bodies", part(n));
      if (sha256 !== f.sha256) { if (this.#remote.bodies.some((b) => b.file === f.file)) await this.#remote.removeBody(f.file); else this.#wrong.add(f.file); await this.#bodies.forget(sha256); throw new Error(`the file ${f.sha256} came with another content`); }
      this.#wanted = new Set([...this.#wanted].filter((h) => h !== f.sha256));
      this.#bodies.came();
      return true;
    };
    let trouble = await this.#each(list, async (f) => {
      if (seen.has(f.sha256)) { await this.#remote.removeBody(f.file); return; }
      seen.add(f.sha256);
      // Another device sends it again when it still needs it.
      if (!await each(f, named) && whole && known(f) && !kept.now.has(f.sha256) && !kept.later.has(f.sha256) && Date.now() - Date.parse(f.created) > REST) await this.#remote.removeBody(f.file);
    });
    // A preset that came may name files itself.
    const now = await this.#named();
    trouble = await this.#each(list.filter((f) => now.now.has(f.sha256)), (f) => each(f, now)) ?? trouble;
    // The audio files of the songs come from their folders.
    const assets = this.#remote.assets.filter((a) => !a.gone && kinds.has("song") && this.#live(a.song));
    return await this.#each(assets, (a) => fetched(a)) ?? trouble;
  }
  /** Audio files that a person changed over there. They are not read again and again. */
  #wrong = new Set<string>();
  /** Two devices can have made the same file at the same time. */
  async #single(files: Far[]): Promise<Far | undefined> {
    if (files.length < 2) return files[0];
    const newest = !text(files[0]);
    const [first, ...rest] = files.toSorted((a, b) => (newest ? b.changed - a.changed : Number(a.gone) - Number(b.gone)) || (a.created + a.file < b.created + b.file ? -1 : 1));
    const content = newest ? "" : await this.#remote.read(first.file);
    for (const f of rest) {
      if (f.gone) continue;
      if (!newest) { const other = await this.#remote.read(f.file); if (other !== content) await this.#keep(f.kind, other, f.name, f.id); }
      await this.#remote.remove(f);
    }
    return first;
  }

  async #one(key: string, f: Far | undefined) {
    let b = (await this.#bases()).get(key);
    if (b?.check && f) { await this.#rescue(f.kind, f, b.check, f.name); b = { ...b, check: undefined }; await this.#remember(key, b); }
    const l = (await this.#items()).find((i) => keyOf(i) === key), mine = l && await markOf(l), edited = mine !== b?.mark;
    if (f && b && f.file === b.file && f.version === b.version) { if (edited) await (l ? this.#send(l, f, b) : this.#drop(key, f)); return; }
    if (!f) {
      if (b && l && !edited && !l.gone) {
        // A list can be late.
        const still = await this.#remote.find(b.file);
        if (still) { await this.#one(key, still); return; }
        if (l.kind === "settings") { await this.#send(l); return; }
        if (l.kind === "server") await this.#computers!.left(l.text);
        else if (l.kind === "plugin") await this.#plugins.drop(`user/${(JSON.parse(l.text) as string[])[0]}`);
        else if (l.kind === "resource") { const [home, path] = JSON.parse(l.text) as string[]; await this.#bodies.drop({ id: `${home}/${path}` }); }
        else { const row = this.#row(l)!; if (!await this.#library.swap(l.kind === "song" ? "songs" : "modules", { ...row, rev: row.rev + 1, gone: Date.now() }, row.rev)) throw new Moved(); }
        await this.#remember(key, null);
      } else if (l && !l.gone) await this.#send(l);
      else if (b) await this.#remember(key, null);
      return;
    }
    const there: Item = { ...f, text: await this.#remote.read(f.file) }, theirs = await markOf(there);
    const same = { mark: theirs, file: f.file, version: f.version, shown: f.shown === shownOf(there) ? f.shown : "" };
    const take = async () => { await this.#take(there, l); await this.#remember(key, same); };
    if (mine === theirs) { await this.#remember(key, same); return; }
    if (b?.mark === theirs) { await this.#remember(key, same); await (l ? this.#send(l, f, { id: key, ...same }) : this.#drop(key, f)); return; }
    if (!l) { if (!f.gone) await take(); else if (b) await this.#remember(key, null); return; }
    // Settings that were never the same as there may be those of a browser that lost its own.
    if (b ? !edited : l.kind === "settings") { await take(); return; }
    // Both sides changed. What was edited wins over what was thrown away.
    const newer = l.changed >= f.changed;
    if (!text(l) || l.text === there.text || (l.gone && f.gone)) { if (newer) await this.#send(l, f, { id: key, ...same }); else await take(); return; }
    if (l.gone) { await take(); return; }
    if (!f.gone) { await this.#keep(l.kind, there.text, f.name, f.id); await this.#remember(key, same); }
    await this.#send(l, f, { id: key, ...same });
  }
  async #drop(key: string, f: Far) {
    const seen = await this.#remote.find(f.file);
    if (seen && seen.version !== f.version) throw new Moved();
    if (seen && !seen.gone) await this.#remote.remove(seen);
    await this.#remember(key, null);
  }
  async #send(l: Item, f?: Far, b?: Base) {
    const remote = this.#remote, key = keyOf(l), shown = shownOf(l), mark = await markOf(l);
    if (!f) { const now = await remote.create(l, shown); await this.#remember(key, { mark, file: now.file, version: now.version, shown: now.shown }); return; }
    // Google Drive cannot write on the condition that a file is still the same. So look right before …
    const seen = await remote.find(f.file);
    if (!seen || seen.version !== f.version) throw new Moved();
    const own = !b || b.shown === f.shown, now = await remote.update(f, l, own ? shown : f.shown), base = { mark, file: now.file, version: now.version, shown: own ? now.shown : "" };
    const check = text(l) ? { known: f.revision, ours: now.revision } : undefined;
    await this.#remember(key, { ...base, check });
    // … and right after.
    if (check) { await this.#rescue(l.kind, now, check, l.name, l.text); await this.#remember(key, base); }
  }
  /** What another device wrote in the moment before this device did becomes a file of its own. */
  async #rescue(kind: Kind, f: Far, { known, ours }: { known: string; ours: string }, name: string, text?: string) {
    if (known === ours) return;
    const all = await this.#remote.revisions(f.file), end = all.includes(ours) ? all.indexOf(ours) : all.length, start = all.includes(known) ? all.indexOf(known) + 1 : Math.max(0, end - 1);
    for (const r of all.slice(start, end)) { const other = await this.#remote.read(f.file, r); if (other !== text) await this.#keep(kind, other, name, f.id); }
  }
}
