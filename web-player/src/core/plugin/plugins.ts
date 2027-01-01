// The folder `Plugins` (spec §51.6). `standard` has the plugins of the player, which come from its site and can come again.
// `user` has what the user added. Only that goes to other devices.
import { type Catalog, type CatalogEntry, catalogEntry } from "../../../../engine/compiler/catalog.ts";
import { checkedDescriptor } from "../../../../engine/host/engine.ts";
import type { Descriptor, Source } from "../../../../engine/host/types.ts";
import { filesOf, openPackage, plainPackage } from "../../../../engine/ui/archive.ts";
import type { Database, Row } from "../database.ts";
import { type Bodies, hashOf } from "./bodies.ts";
import { type OfferedPlugin, fetchOffered as defaultFetchOffered } from "./offered.ts";

/** `off`: the user does not want it now. `gone`: it was removed, and its files stayed. */
export interface PluginRow extends Row { plugin: string; origin: "standard" | "user"; name: string; vendor: string; version: string; kind: CatalogEntry["kind"]; form: "wasm" | "soraotoplug"; sha256: string; size: number; off?: boolean; gone?: boolean; changed: number }
/** A file that can be installed. `same` has the plugin with this ID that is there, or was. */
export interface Checked { body: Blob; row: PluginRow; same?: PluginRow }
/** `resources` are the files of the package beside the module. Only plugins of the player have a renderer (spec §31.16). */
export interface Opened { module: WebAssembly.Module; resources: ReadonlyMap<string, Blob>; shared: boolean; renderer?: Source["renderer"] }

const INSTALLED = /^(?:plugin:(.+)|songs\/Plugins\/(.+)\.(?:wasm|soraotoplug))$/;
/** The ID of an installed plugin that a song imports, by its ID or by its place. The folder is the whole search path, and has one plugin for an ID. */
export const installedId = (module: string) => { const m = INSTALLED.exec(module); return m?.[1] ?? m?.[2]; };
/** What a song writes after `from`. */
export const importPath = (p: { plugin: string; form: PluginRow["form"] | "server" }) => (p.form === "server" ? JSON.stringify(`server:${p.plugin}`) : p.plugin);
/** What a song names for it. */
export const moduleOf = (p: Parameters<typeof importPath>[0]) => `${p.form === "server" ? "server" : "plugin"}:${p.plugin}`;
/** The folder with the files of the user for a plugin. Another origin with the same ID never sees them. */
export const homeOf = ({ id, module }: Pick<CatalogEntry, "id" | "module">) => `${module.startsWith("server:") ? "server" : installedId(module) !== undefined ? "user" : /\.(?:wasm|soraotoplug)$/.test(module) ? "url" : "standard"}:${id}`;
export const goodId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9][\w.-]{0,149}$/.test(id) && !id.includes("..");

const WASM = 0x6d736100, ZIP = 0x04034b50, MOST = 256 << 20, NONE: ReadonlyMap<string, Blob> = new Map();
const compiled = async (code: Blob) => { if (code.size > MOST) throw new TypeError("the plugin is too large"); return WebAssembly.compile(await code.arrayBuffer()); };
/** A renderer runs with the rights of the page, so it may only come with the player. */
export function withoutRenderer<T extends Pick<Descriptor, "name" | "renderer">>(d: T, files?: ReadonlyMap<string, Blob>): T {
  if (d.renderer || files?.size) throw new TypeError(`${d.name} has a program that makes its sound, and only plugins of the player may run one`);
  return d;
}
/** Refuses a descriptor that a song could not use. */
function good(d: Descriptor): Descriptor {
  const text = (v: unknown) => typeof v === "string" && !!v.trim() && v.length <= 200;
  if (!goodId(d.id)) throw new TypeError("the plugin has no good id");
  if (!text(d.name) || !text((d as any).vendor) || !text((d as any).version)) throw new TypeError("the plugin has no name, vendor or version");
  if (!["instrument", "effect"].includes((d as any).kinds?.[0])) throw new TypeError("it is no instrument and no effect");
  if (!Array.isArray(d.parameters) || !Array.isArray(d.audio_buses)) throw new TypeError("the descriptor is broken");
  return d;
}
/** The same for an instrument of a sound server. Its program is not in the page. */
export function checkedServed(d: Descriptor): Descriptor {
  good(d);
  if (!d.renderer) throw new TypeError(`${d.name} makes its sound while the song plays, which this version cannot use yet`);
  return d;
}
/** Refuses what a song could not use. Nothing of the plugin runs. */
function described(module: WebAssembly.Module, renderer?: ReadonlyMap<string, Blob>, allowRenderer = false): Descriptor {
  if (WebAssembly.Module.customSections(module, "soraoto.plugin.v1").length !== 1) throw new TypeError("this is not a plugin");
  const d = good(checkedDescriptor(module));
  const has = new Set(WebAssembly.Module.exports(module).map((x) => x.name)), absent = ["layout", "create", "control", "activate", "start_processing", "process"].filter((n) => !has.has(`soraoto_plugin_${n}`));
  if (absent.length) throw new TypeError(`the plugin has no ${absent.join(", ")}`);
  return allowRenderer ? d : withoutRenderer(d, renderer);
}

export class Plugins {
  #db: Database; #bodies: Bodies; #catalog: () => Promise<Catalog>; #download: (module: string, form: PluginRow["form"]) => Promise<Blob>;
  #offered: () => Promise<readonly OfferedPlugin[]>;
  #fetchOffered: (entry: OfferedPlugin, opts: { signal?: AbortSignal; progress?: (share: number) => void }) => Promise<Blob>;
  /** By the origin and the SHA-256 of what was opened. */
  #open = new Map<string, Promise<Opened>>();
  constructor(db: Database, bodies: Bodies, { catalog, download, offered = async () => [], fetchOffered = (entry, opts) => defaultFetchOffered(entry, opts) }: {
    catalog(): Promise<Catalog>;
    download(module: string, form: PluginRow["form"]): Promise<Blob>;
    offered?(): Promise<readonly OfferedPlugin[]>;
    fetchOffered?(entry: OfferedPlugin, opts: { signal?: AbortSignal; progress?: (share: number) => void }): Promise<Blob>;
  }) {
    [this.#db, this.#bodies, this.#catalog, this.#download, this.#offered, this.#fetchOffered] = [db, bodies, catalog, download, offered, fetchOffered];
  }

  async #listOffered(): Promise<readonly OfferedPlugin[]> {
    try { return await this.#offered(); } catch { return []; }
  }
  async #trustedOffered(sha256: string, id?: string): Promise<OfferedPlugin | undefined> {
    return (await this.#listOffered()).find((o) => o.sha256 === sha256 && (!id || o.id === id));
  }

  async all() { return (await this.#db.all<PluginRow>("plugins")).sort((a, b) => a.name.localeCompare(b.name)); }
  #user(id: string) { return this.#db.get<PluginRow>("plugins", `user/${id}`); }
  #once(key: string, open: () => Promise<Opened>) {
    let made = this.#open.get(key);
    if (!made) { this.#open.set(key, (made = open())); made.catch(() => this.#open.delete(key)); }
    return made;
  }

  // The plugins of the player

  /** The one that is kept, when it is the version of this page. Else the one of the site, which then is kept. */
  async standard(module: string): Promise<Opened> {
    const entry = Object.values(await this.#catalog()).find((e) => e.module === module), file = entry?.file;
    if (!file) throw new Error(`the player has no plugin ${module}`);
    const { form = "wasm", ...whole } = file;
    return this.#once(`standard:${file.sha256}`, async () => {
      const kept = await this.#bodies.get(file.sha256).catch(() => undefined);
      let body = kept && await hashOf(kept).catch(() => "") === file.sha256 ? kept : undefined;
      if (!body) {
        body = await this.#download(module, form);
        if (await hashOf(body) !== file.sha256) throw new Error(`${module} is not the file that this version of the player needs`);
        // What cannot be kept is used as it is.
        try { if (kept) await this.#bodies.forget(file.sha256); await this.#bodies.put(body); } catch { /* the next page gets it again */ }
      }
      const id = `standard/${entry.id}`, { name, vendor, version } = entry.about!;
      try {
        if ((await this.#db.get<PluginRow>("plugins", id))?.sha256 !== file.sha256) { await this.#db.put("plugins", { id, plugin: entry.id, origin: "standard", name, vendor, version, kind: entry.kind, form, ...whole, changed: Date.now() } as PluginRow); this.#bodies.tell("standard"); }
      } catch { /* the same */ }
      if (form === "wasm") return { module: await compiled(body), resources: NONE, shared: true };
      const { code, resources, renderer } = await openPackage(body), files = new Map(Object.entries({ renderer, resources }).flatMap(([folder, all]) => [...all].map(([path, b]) => [`${folder}/${path}`, b] as const)));
      return { module: await compiled(code), resources, shared: true, ...(renderer.size && { renderer: { id: file.sha256, files } }) };
    });
  }
  /** Gets all standard plugins, each once for a version. */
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
    const rawHash = await hashOf(file), trusted = await this.#trustedOffered(rawHash);
    // Offered packages are kept verbatim so their SHA-256 matches the trusted offered list (§31.16, §51.6).
    const body = trusted || head !== ZIP ? file : await plainPackage(file);
    const { code, resources, renderer } = head === ZIP ? await openPackage(body) : { code: file, resources: NONE, renderer: NONE }, module = await compiled(code), d = described(module, renderer, !!trusted);
    if (trusted && d.id !== trusted.id) throw new TypeError("the plugin ID does not match the offered list");
    const entry = catalogEntry(d, ""), own = await filesOf(module), twice = [...resources.keys()].find((path) => own.has(`resources/${path}`));
    if (twice) throw new TypeError(`resources/${twice} is there twice`);
    const sha256 = trusted ? rawHash : await hashOf(body);
    const row: PluginRow = { id: `user/${d.id}`, plugin: d.id, origin: "user", name: entry.about!.name, vendor: entry.about!.vendor, version: entry.about!.version, kind: entry.kind, form: head === ZIP ? "soraotoplug" : "wasm", sha256, size: body.size, changed: 0 }, same = await this.#user(d.id);
    return { body, row, ...(same && { same }) };
  }
  /** Downloads an offered plugin via the same-origin relay, verifies its size and SHA-256, and installs it. */
  async downloadOffered(entry: OfferedPlugin, opts: { signal?: AbortSignal; progress?: (share: number) => void } = {}): Promise<PluginRow> {
    const body = await this.#fetchOffered(entry, opts);
    if (body.size !== entry.size) throw new Error(`${entry.displayName} has an unexpected size`);
    if (await hashOf(body) !== entry.sha256) throw new Error(`${entry.displayName} did not match the expected SHA-256`);
    const found = await this.check(body);
    if (found.row.plugin !== entry.id || found.row.sha256 !== entry.sha256) throw new Error(`${entry.displayName} does not match the offered list`);
    return this.install(found, true);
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

  /** The installed plugin that a song imports, or a reason why there is none. No other plugin takes its place. `evenOff` is only for looking at it. */
  async installed(id: string, evenOff = false): Promise<Opened> {
    const row = await this.#user(id);
    if (!row || row.gone) {
      const offered = (await this.#listOffered()).find((o) => o.id === id);
      if (offered) throw new Error(`The plugin ${offered.displayName} (${id}) is not installed. Download it from the Plugins tab.`);
      throw new Error(`The plugin ${id} is not installed`);
    }
    if (row.off && !evenOff) throw new Error(`The plugin ${id} is switched off`);
    const body = await this.#bodies.need(row.sha256);
    if (!body) throw new Error(`The plugin ${id} is still on another device`);
    return this.#once(`user:${row.sha256}`, async () => {
      const trusted = await this.#trustedOffered(row.sha256, id);
      const allowRenderer = !!trusted && await hashOf(body) === trusted.sha256;
      const { code, resources, renderer } = row.form === "soraotoplug" ? await openPackage(body) : { code: body, resources: NONE, renderer: NONE }, module = await compiled(code);
      if (described(module, renderer, allowRenderer).id !== id) throw new Error(`The file of the plugin ${id} is another plugin`);
      if (allowRenderer && renderer.size) {
        const files = new Map(Object.entries({ renderer, resources }).flatMap(([folder, all]) => [...all].map(([path, b]) => [`${folder}/${path}`, b] as const)));
        return { module, resources, shared: false, renderer: { id: trusted.sha256, files } };
      }
      return { module, resources, shared: false };
    });
  }
}
