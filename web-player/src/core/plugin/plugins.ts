// The folder `Plugins` (spec §51.6). `standard` has the plugins of the player, which come from its site and can come again.
// `user` has what the user added. Only that goes to other devices.
import { type Catalog, type CatalogEntry, catalogEntry } from "../../../../engine/compiler/catalog.ts";
import { checkedDescriptor } from "../../../../engine/host/engine.ts";
import type { Descriptor } from "../../../../engine/host/types.ts";
import { filesOf, openPackage, plainPackage } from "../../../../engine/ui/archive.ts";
import type { Database, Row } from "../database.ts";
import { type Bodies, hashOf } from "./bodies.ts";

/** `off`: the user does not want it now. `gone`: it was removed, and its files stayed. */
export interface PluginRow extends Row { plugin: string; origin: "standard" | "user"; name: string; vendor: string; version: string; kind: CatalogEntry["kind"]; form: "wasm" | "soraotoplug"; sha256: string; size: number; off?: boolean; gone?: boolean; changed: number }
/** A file that can be installed. `same` has the plugin with this ID that is there, or was. */
export interface Checked { body: Blob; row: PluginRow; same?: PluginRow }
/** `resources` are the files of the package beside the module. */
export interface Opened { module: WebAssembly.Module; resources: ReadonlyMap<string, Blob>; shared: boolean }

const INSTALLED = /^songs\/Plugins\/(.+)\.(?:wasm|soraotoplug)$/;
/** The ID of an installed plugin that a song imports. */
export const installedId = (module: string) => INSTALLED.exec(module)?.[1];
/** How a song imports it. */
export const importPath = (p: Pick<PluginRow, "plugin" | "form">) => `./Plugins/${p.plugin}.${p.form}`;
/** The folder with the files of the user for a plugin. Another origin with the same ID never sees them. */
export const homeOf = ({ id, module }: Pick<CatalogEntry, "id" | "module">) => `${installedId(module) !== undefined ? "user" : /\.(?:wasm|soraotoplug)$/.test(module) ? "url" : "standard"}:${id}`;
export const goodId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9][\w.-]{0,149}$/.test(id) && !id.includes("..");

const WASM = 0x6d736100, ZIP = 0x04034b50, MOST = 256 << 20, NONE: ReadonlyMap<string, Blob> = new Map();
const compiled = async (code: Blob) => { if (code.size > MOST) throw new TypeError("the plugin is too large"); return WebAssembly.compile(await code.arrayBuffer()); };
/** Refuses what a song could not use. Nothing of the plugin runs. */
function described(module: WebAssembly.Module): Descriptor {
  if (WebAssembly.Module.customSections(module, "soraoto.plugin.v1").length !== 1) throw new TypeError("this is not a plugin");
  const d = checkedDescriptor(module), text = (v: unknown) => typeof v === "string" && !!v.trim() && v.length <= 200;
  if (!goodId(d.id)) throw new TypeError("the plugin has no good id");
  if (!text(d.name) || !text((d as any).vendor) || !text((d as any).version)) throw new TypeError("the plugin has no name, vendor or version");
  if (!["instrument", "effect"].includes((d as any).kinds?.[0])) throw new TypeError("it is no instrument and no effect");
  const has = new Set(WebAssembly.Module.exports(module).map((x) => x.name)), absent = ["layout", "create", "control", "activate", "start_processing", "process"].filter((n) => !has.has(`soraoto_plugin_${n}`));
  if (absent.length) throw new TypeError(`the plugin has no ${absent.join(", ")}`);
  if (!Array.isArray(d.parameters) || !Array.isArray(d.audio_buses)) throw new TypeError("the descriptor is broken");
  return d;
}

export class Plugins {
  #db: Database; #bodies: Bodies; #catalog: () => Promise<Catalog>; #download: (path: string) => Promise<Blob>;
  /** By the SHA-256 of what was opened. */
  #open = new Map<string, Promise<Opened>>();
  constructor(db: Database, bodies: Bodies, { catalog, download }: { catalog(): Promise<Catalog>; download(path: string): Promise<Blob> }) { [this.#db, this.#bodies, this.#catalog, this.#download] = [db, bodies, catalog, download]; }

  async all() { return (await this.#db.all<PluginRow>("plugins")).sort((a, b) => a.name.localeCompare(b.name)); }
  #user(id: string) { return this.#db.get<PluginRow>("plugins", `user/${id}`); }
  #once(sha256: string, open: () => Promise<Opened>) {
    let made = this.#open.get(sha256);
    if (!made) { this.#open.set(sha256, (made = open())); made.catch(() => this.#open.delete(sha256)); }
    return made;
  }

  // The plugins of the player

  /** The one that is kept, when it is the version of this page. Else the one of the site, which then is kept. */
  async standard(module: string): Promise<Opened> {
    const entry = Object.values(await this.#catalog()).find((e) => e.module === module), file = entry?.file;
    if (!file) throw new Error(`the player has no plugin ${module}`);
    return this.#once(file.sha256, async () => {
      const kept = await this.#bodies.get(file.sha256).catch(() => undefined);
      let body = kept && await hashOf(kept).catch(() => "") === file.sha256 ? kept : undefined;
      if (!body) {
        body = await this.#download(module);
        if (await hashOf(body) !== file.sha256) throw new Error(`${module} is not the file that this version of the player needs`);
        // What cannot be kept is used as it is.
        try { if (kept) await this.#bodies.forget(file.sha256); await this.#bodies.put(body); } catch { /* the next page gets it again */ }
      }
      const id = `standard/${entry.id}`, { name, vendor, version } = entry.about!;
      try {
        if ((await this.#db.get<PluginRow>("plugins", id))?.sha256 !== file.sha256) { await this.#db.put("plugins", { id, plugin: entry.id, origin: "standard", name, vendor, version, kind: entry.kind, form: "wasm", ...file, changed: Date.now() } as PluginRow); this.#bodies.tell("standard"); }
      } catch { /* the same */ }
      return { module: await compiled(body), resources: NONE, shared: true };
    });
  }
  /** Gets all of them, each once for a version. */
  async stock() {
    const wanted = Object.values(await this.#catalog()).filter((e) => e.file);
    await Promise.all(wanted.map((e) => this.standard(e.module)));
    for (const p of await this.all()) if (p.origin === "standard" && !wanted.some((e) => e.id === p.plugin)) { await this.#db.delete("plugins", p.id); this.#bodies.tell("standard"); }
  }

  // The plugins of the user

  /** Looks at a `.wasm` or a `.soraotoplug` without running it. Nothing is written. */
  async check(file: Blob): Promise<Checked> {
    const head = file.size < 4 ? 0 : new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0, true);
    if (head !== WASM && head !== ZIP) throw new TypeError("this is neither a .wasm nor a .soraotoplug");
    const body = head === ZIP ? await plainPackage(file) : file, { code, resources } = head === ZIP ? await openPackage(body) : { code: file, resources: NONE }, module = await compiled(code), d = described(module);
    const entry = catalogEntry(d, ""), own = await filesOf(module), twice = [...resources.keys()].find((path) => own.has(`resources/${path}`));
    if (twice) throw new TypeError(`resources/${twice} is there twice`);
    const row: PluginRow = { id: `user/${d.id}`, plugin: d.id, origin: "user", name: entry.about!.name, vendor: entry.about!.vendor, version: entry.about!.version, kind: entry.kind, form: head === ZIP ? "soraotoplug" : "wasm", sha256: await hashOf(body), size: body.size, changed: 0 }, same = await this.#user(d.id);
    return { body, row, ...(same && { same }) };
  }
  /** Without `inherit` the files of the plugin that was there go to a folder of their own. */
  async install({ body, row, same }: Checked, inherit = true): Promise<PluginRow> {
    await this.#bodies.put(body);
    if (!inherit) { const from = `user:${row.plugin}`, to = `former:${row.plugin}:${Date.now().toString(36)}`; for (const r of await this.#bodies.all()) if (r.home === from) await this.#bodies.rename(r, r.path, to); }
    const next: PluginRow = { ...row, ...(same?.off && !same.gone && { off: true }), changed: Date.now() };
    await this.take(next);
    return next;
  }
  /** Writes a row alone. Its content may still be on another device. */
  async take(row: PluginRow) { await this.#db.put("plugins", row); this.#bodies.tell("plugins"); }
  switch(row: PluginRow, off: boolean) { const { off: _, ...rest } = row; return this.take({ ...rest, ...(off && { off }), changed: Date.now() }); }
  /** With its files, or without them. Then only its name stays, so that the next plugin with this ID can be told from it. */
  async remove(row: PluginRow, files: boolean) {
    const own = (await this.#bodies.all()).filter((r) => r.home === `user:${row.plugin}`);
    if (files) for (const r of own) await this.#bodies.drop(r);
    if (files || !own.length) await this.drop(row.id); else await this.take({ ...row, gone: true, changed: Date.now() });
  }
  async drop(id: string) { await this.#db.delete("plugins", id); this.#bodies.tell("plugins"); }

  /** The installed plugin that a song imports, or a reason why there is none. No other plugin takes its place. */
  async installed(id: string): Promise<Opened> {
    const row = await this.#user(id);
    if (!row || row.gone) throw new Error(`The plugin ${id} is not installed`);
    if (row.off) throw new Error(`The plugin ${id} is switched off`);
    const body = await this.#bodies.need(row.sha256);
    if (!body) throw new Error(`The plugin ${id} is still on another device`);
    return this.#once(row.sha256, async () => {
      const { code, resources } = row.form === "soraotoplug" ? await openPackage(body) : { code: body, resources: NONE }, module = await compiled(code);
      if (described(module).id !== id) throw new Error(`The file of the plugin ${id} is another plugin`);
      return { module, resources, shared: false };
    });
  }
}
