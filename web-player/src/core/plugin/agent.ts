// The plugins of the open song, and those that it could import, for an AI agent: what they are, whether their states are right, and their commands (spec §70.3, §70.12).
// It works with instances of its own, as the screens do. Nothing here reaches the instance that sounds.
import { type CatalogEntry, catalogEntry } from "../../../../engine/compiler/catalog.ts";
import type { Catalog } from "../../../../engine/compiler/index.ts";
import { resolve } from "../../../../engine/compiler/names.ts";
import type { Device } from "../../../../engine/compiler/song.ts";
import { type SlotFiles, stateBytes, writeState } from "../../../../engine/compiler/state.ts";
import { descriptorOf } from "../../../../engine/host/descriptor.ts";
import type { Descriptor } from "../../../../engine/host/types.ts";
import { importPlugin } from "../../edit/definitions.ts";
import { type DeviceEdit, editDevice, nodeOf, valuesOf } from "../../edit/device.ts";
import { deviceText } from "../../edit/state.ts";
import type { Song } from "../../edit/tree.ts";
import type { Session } from "../session.ts";
import { type Made, SONG } from "../song.ts";
import type { Resource, Shelf } from "./bodies.ts";
import { Editor, type FileOf, type Thread } from "./editor.ts";
import { GUIDE, type Package, packageOf } from "./packages.ts";
import { type Given, type Now, Panel } from "./panel.ts";
import { type Opened, homeOf } from "./plugins.ts";

export interface Plugins { session: Session; /** Where the files of a plugin are, by its folder. */ shelf(home: string): Shelf; catalog(): Promise<Catalog>; offers(): Promise<Offer[]>; open(module: string): Promise<Opened>; thread(module: string): Thread }
/** A plugin that is here and that a song can import. `version` is another one when its program is. `away`: why it cannot work now. */
export interface Offer { plugin: string; name: string; path: string; module: string; version: string; away?: string; descriptor(): Promise<Descriptor> }
/** A name that a song can use. `external`: somebody else wrote it and its texts. `import`: the line that the open song still needs for it. */
export interface Known { name: string; entry: CatalogEntry; external: boolean; import?: string; away?: string }
export interface Placed extends Known { place: string; channel: string; device: Device; index: number | null }
export interface StateError { place: string; key: string; reason: string; external: boolean }
export interface Checked { errors: StateError[]; /** Places whose plugin could not tell, and why. */ unchecked: { place: string; reason: string }[] }

/** For all checks of one text together. */
const PATIENCE = 10_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class AgentPlugins {
  #on: Plugins;
  /** What a plugin said about a state, by the plugin and all that it was given. */
  #said = new Map<string, { path: string; message: string }[]>();
  #entries = new Map<string, CatalogEntry>();
  constructor(on: Plugins) { this.#on = on; }

  /** Everything that the open song can use: what comes with the player, what it imports, and what it could import. */
  async known(): Promise<Known[]> {
    const { file, made } = this.#on.session.state, own = Object.entries(await this.#on.catalog()).map(([name, entry]) => ({ name, entry, external: false }));
    const imports = file.items.flatMap((i) => (i.kind === "import" && i.plugin ? [{ name: i.plugin.text, module: resolve(i.file.value, SONG) }] : [])), others: Known[] = [];
    for (const { name, module } of imports) {
      if (module === undefined) continue;
      // One that no track uses yet was not looked at by the compiler.
      try { others.push({ name, entry: made?.plugins?.get(module) ?? catalogEntry(descriptorOf((await this.#on.open(module)).module), module), external: true }); } catch { /* The song says what is wrong with it. */ }
    }
    const here: Known[] = [...own.filter((k) => !others.some((o) => o.name === k.name)), ...others], taken = here.map((k) => k.name);
    for (const { descriptor, module, version, away, ...o } of await this.#on.offers()) {
      // The same name and line as when the user adds it. Without a change the song has it already.
      const { changes: [change], name } = importPlugin("", file, o, taken), key = `${module} ${version}`;
      if (!change) continue;
      let entry = this.#entries.get(key);
      try { if (!entry) this.#entries.set(key, (entry = catalogEntry(await descriptor(), module))); } catch { continue; }
      taken.push(name);
      here.push({ name, entry, external: true, import: change.text.trim(), ...(away && { away }) });
    }
    return here;
  }
  /** The guide of a bundled plugin is in the catalog, so nothing has to be fetched for it. */
  async guide(entry: CatalogEntry) { return entry.texts ? entry.texts[GUIDE] : (await this.package(entry)).guide; }
  package(entry: CatalogEntry): Promise<Package> { return packageOf(entry, () => this.#on.open(entry.module)); }
  /** Files of the user that a plugin may use, by `slot/name`. */
  async files(entry: CatalogEntry): Promise<Resource[]> { return (await Promise.all((entry.slots ?? []).map((s) => this.#on.shelf(homeOf(entry)).resources(homeOf(entry), s.id)))).flat(); }

  /** Every sound and effect of a song. Effects with the same name have their number behind it. */
  async devices(made: Made): Promise<Placed[]> {
    const catalog = await this.#on.catalog(), out: Placed[] = [];
    for (const c of made.song.channels) for (const [index, device] of [[null, c.sound] as const, ...c.effects.map((e, i) => [i, e] as const)]) {
      if (!device) continue;
      const own = catalog[device.name]?.module === device.module, entry = own ? catalog[device.name] : made.plugins?.get(device.module);
      if (!entry) continue;
      const alike = c.effects.flatMap((e, i) => (e.name === device.name ? [i] : []));
      out.push({ name: device.name, entry, external: !own, channel: c.name, device, index, place: index === null ? `${c.name}.sound` : `${c.name}.effects.${device.name}${alike.length > 1 ? `[${alike.indexOf(index) + 1}]` : ""}` });
    }
    return out;
  }

  /** Asks each plugin whether its state in the song is right. */
  async check(made: Made): Promise<Checked> {
    const out: Checked = { errors: [], unchecked: [] }, until = Date.now() + PATIENCE;
    for (const { place, entry, device, external } of await this.devices(made)) {
      if (!device.state) continue;
      const key = `${entry.id} ${entry.module} ${writeState(device.state)} ${JSON.stringify([device.files, device.slots])}`;
      try {
        let said = this.#said.get(key);
        if (!said) {
          if (Date.now() > until) throw new Error("there was no time to ask the plugin");
          said = await this.#ask(entry, device);
          if (this.#said.size > 200) this.#said.clear();
          this.#said.set(key, said);
        }
        out.errors.push(...said.map((p) => ({ place, key: String(p.path), reason: String(p.message), external })));
      } catch (e) { out.unchecked.push({ place, reason: message(e) }); }
    }
    return out;
  }
  async #ask(entry: CatalogEntry, { state, files, slots }: Device) {
    const bodies = this.#on.shelf(homeOf(entry)), blobs: Record<string, Blob> = {}, given: FileOf[] = [];
    for (const { sha256, ...f } of filesIn(files, slots)) {
      const body = await bodies.get(sha256), uri = `asset://${sha256}`;
      if (!body) throw new Error(`the file ${f.name} is not on this device`);
      blobs[uri] = body;
      given.push({ ...f, size: body.size, uri });
    }
    const { module } = await this.#on.open(entry.module), { resources } = await this.package(entry);
    // The state itself stays out, because an instance may refuse to begin with a wrong one.
    const editor = new Editor(descriptorOf(module), { module, given: { sampleRate: 48000, params: {}, state: {}, files: given }, blobs, resources: new Map([...resources].map(([path, body]) => [`plugin://${entry.id}/${path}`, body])) }, this.#on.thread(entry.module));
    try { return await editor.check("song", stateBytes(state!)); } finally { editor.close(); }
  }

  /** Runs a command of a device in the open song. All its changes are one step of the undo. */
  async run({ entry, device, channel, index, name }: Placed, made: Made, command: string, args: Given[]): Promise<{ result: unknown; changed: boolean }> {
    const { session } = this.#on, at = { name, entry, find: (file: Song) => nodeOf(file, channel, index) };
    let trouble = "", changed = false;
    const result = await this.#command(entry, { params: valuesOf(entry, device, Number(made.song.tempo[0]?.a ?? 120)), preset: device.preset, state: device.state, files: device.files, slots: device.slots }, command, args, async (e) => {
      // Somebody may have changed the song while the command ran. Then its answer is about another one.
      const refused = await session.edit((source, _, was) => { if (was !== made) { trouble = "the song changed while the command ran"; return []; } const all = editDevice(source, at, e); changed = all.length > 0; return all; }, { said: { key: "said.agentEdited" } });
      if (refused) { changed = false; trouble = `the song could not take the change: ${refused.values?.detail ?? refused.key}`; }
      return !trouble;
    });
    if (trouble) throw new Error(trouble);
    return { result, changed };
  }
  /** Runs a command of a plugin as it is before anything is set. No song changes. `sound`: what the command made of the plugin, as a song writes it. */
  async tryOut({ entry, name }: Pick<Known, "entry" | "name">, command: string, args: Given[]): Promise<{ result: unknown; sound?: string }> {
    let made: DeviceEdit | undefined;
    const result = await this.#command(entry, { params: Object.fromEntries(entry.parameters.map((p) => [p.path, p.default])) }, command, args, async (e) => {
      // Another preset has other values.
      made = { ...made, ...e, values: { ...(e.preset === undefined && made?.values), ...e.values } };
      return true;
    });
    return { result, ...(made && { sound: deviceText(`${name}${made.preset ? `.${made.preset}` : ""}`, entry, Object.fromEntries(Object.entries(made.values).flatMap(([k, v]) => (v === null ? [] : [[k, v]]))), made.kept) }) };
  }
  async #command(entry: CatalogEntry, now: Now, command: string, args: Given[], edit: (e: DeviceEdit) => Promise<boolean>): Promise<unknown> {
    const { session } = this.#on, panel = new Panel(entry, await this.package(entry), now, {
      edit, preview() {}, calm() {}, copy: async () => {}, note() {}, hush() {}, menu() {}, pick: async () => [], name: async () => null, say() {}, log: (what, values) => session.log.add(what, values),
    }, { bodies: this.#on.shelf(homeOf(entry)), module: async () => (await this.#on.open(entry.module)).module, thread: () => this.#on.thread(entry.module), user: { read: async () => undefined, write: async () => {} } });
    try { return await panel.ask(command, args); } finally { panel.close(); }
  }
}
const filesIn = (files: Record<string, string> = {}, slots: SlotFiles = {}): { name: string; sha256: string; slot?: string }[] => [...Object.entries(files).map(([name, sha256]) => ({ name, sha256 })), ...Object.entries(slots).flatMap(([slot, all]) => Object.entries(all).map(([name, sha256]) => ({ name, slot, sha256 })))];
