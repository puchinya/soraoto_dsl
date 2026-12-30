// What stands behind the screen of one plugin in a song: its values, its instance, its files and what the user keeps.
// Nothing here reaches the instance that sounds. Every change goes through an edit of the song (spec §70.7).
import type { CatalogEntry } from "../../../../engine/compiler/catalog.ts";
import { type SlotFiles, type StateMap, stateBytes, stateOf, writeState } from "../../../../engine/compiler/state.ts";
import { Float } from "../../../../engine/host/cbor.ts";
import { descriptorOf, normalizedOf } from "../../../../engine/host/descriptor.ts";
import type { WindowSound } from "../../../../engine/host/remote.ts";
import type { Descriptor, Value } from "../../../../engine/host/types.ts";
import type { Argument, Condition, Step } from "../../../../engine/ui/screen.ts";
import type { DeviceEdit } from "../../edit/device.ts";
import type { Kept } from "../../edit/state.ts";
import { MOST_WRITTEN, type Missing, PRESETS, type Resource, type Shelf, addToSlot, presetPath } from "./bodies.ts";
import { wrongIn } from "./drawing.ts";
import { type Drawing, Editor, type FileOf, type Listed, type Target, type Thread, type UiOutput } from "./editor.ts";
import type { Package } from "./packages.ts";
import { homeOf } from "./plugins.ts";
import { type PresetFile, type Used, readPreset, writePreset } from "./presets.ts";

/** What the song says about the plugin now. */
export interface Now { params: Record<string, Value>; preset?: string; state?: StateMap; files?: Record<string, string>; slots?: SlotFiles }
export type Edit = DeviceEdit;
export interface Choice { value: string; label: string }
export interface View {
  states: Record<string, string>;
  /** The command that runs, with how far it is. */
  running: { id: string; share: number | null; title: string } | null;
  /** Commands whose last run failed, and why. */
  failed: Record<string, string>;
  choices: Record<string, Choice[]>;
  drawings: Record<string, Drawing>;
  /** Files of the user by slot, and the presets of the user. */
  slots: Record<string, Resource[]>;
  /** Files currently being imported into each slot, with progress (0..1). */
  uploading: Record<string, { name: string; share: number }>;
  presets: Resource[];
  /** Why the instance ended. Then the usual screen takes over. */
  broken: string | null;
  /** Files of the song whose content is not here. */
  missing: Missing[];
}
export interface Port {
  /** False when the song could not be changed. */
  edit(edit: Edit): Promise<boolean>;
  preview(values: Record<string, Value>): void;
  calm(): void;
  copy(text: string): Promise<void>;
  /** `holds`: the user holds something on a canvas, which ends the note. Nothing ends the one of a button. */
  note(pitch: number, velocity: number, holds: boolean): void;
  hush(): void;
  /** A command begins, within the click of the user. It may open a window that sounds. */
  attend?(): void;
  /** Sound of that window. */
  heard?(sound: WindowSound): void;
  menu(items: { id: number; label: string; checked?: boolean | null; enabled?: boolean | null }[], chosen: (id: number | null) => void, canvas?: string): void;
  /** Files that the user chooses. */
  pick(extensions: string[], many: boolean): Promise<File[]>;
  /** A name that the user gives, or null. */
  name(now: string): Promise<string | null>;
  say(problem: string): void;
  log(what: string, values?: Record<string, unknown>): void;
}
export interface Backing {
  bodies: Shelf;
  module(): Promise<WebAssembly.Module>;
  thread(): Thread;
  /** What `.soraoto.user` has for this place, and where it goes. */
  user: { read(): Promise<{ view?: StateMap; state?: StateMap } | undefined>; write(change: { view?: StateMap; state?: StateMap }): Promise<void> };
}
/** An argument of a command from somebody who does not see the screen. */
export type Given = { kind: "value"; value: string | number | boolean } | { kind: "files"; rows: Resource[] };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Files of the plugin and those of the user can have the same name. */
const placeOf = (f: { slot?: string; name: string }) => `${f.slot ?? ""}/${f.name}`;
type Held = { state?: StateMap | null; files?: Record<string, string> | null; slots?: SlotFiles | null };
const named = ({ files, slots }: Held) => [...Object.entries(files ?? {}).map(([name, sha256]): { name: string; slot?: string; sha256: string } => ({ name, sha256 })), ...Object.entries(slots ?? {}).flatMap(([slot, f]) => Object.entries(f).map(([name, sha256]) => ({ name, slot, sha256 })))];
const keyOf = (h: Held) => `${h.state ? writeState(h.state) : ""}/${JSON.stringify(named(h).map((f) => [placeOf(f), f.sha256]).sort(([a], [b]) => (a < b ? -1 : 1)))}`;

export class Panel {
  readonly entry: CatalogEntry; readonly package: Package;
  #port: Port; #backing: Backing;
  #listeners = new Set<() => void>();
  #view: View;
  #now: Now;
  #editor: Promise<Editor> | null = null; #alive: Editor | null = null;
  /** The state that the instance and the song agree on. */
  #same = ""; #params = "";
  /** Files that the instance has: their revision and hash. */
  #known = new Map<string, { revision: number; sha256: string }>();
  /** The content of each file that the instance was given, by its slot and name. */
  #given = new Map<string, string>();
  /** What the instance knows of the places that it writes itself: hashes by path. */
  #told = new Map<string, string>();
  #open = 0; #pending: { values: Record<string, Value>; song?: boolean; user?: boolean; preset?: string } = { values: {} };
  #events: any[] = []; #sending = false; #canvases = new Map<string, object>(); #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #asked = new Set<string>(); #last: Promise<unknown> = Promise.resolve(); #sounding = false; #closed = false; #unlisten: () => void;

  constructor(entry: CatalogEntry, pack: Package, now: Now, port: Port, backing: Backing) {
    [this.entry, this.package, this.#now, this.#port, this.#backing] = [entry, pack, now, port, backing];
    this.#view = { states: Object.fromEntries(Object.entries(pack.screen?.states ?? {}).map(([n, all]) => [n, all[0]])), running: null, failed: {}, choices: {}, drawings: {}, slots: {}, uploading: {}, presets: [], broken: null, missing: [] };
    this.#unlisten = backing.bodies.listen((what) => { if (what === "resources") void this.#shelves(); else if (what === "bodies") void this.#arrived(); });
    void this.#shelves();
    if (pack.screen && Object.keys(pack.screen.states).length) void backing.user.read().then((u) => { const kept = Object.entries(u?.view ?? {}).filter(([n, v]) => pack.screen!.states[n]?.includes(v as string)); if (kept.length) this.#set({ states: { ...this.#view.states, ...Object.fromEntries(kept) as Record<string, string> } }); }, () => {});
  }
  /** Its folder with the files of the user. */
  get home() { return homeOf(this.entry); }
  /** What the instance has, when it is what the song names. */
  #list(files: Listed[], now: Now) { const hash = new Map(named(now).map((f) => [placeOf(f), f.sha256])); return files.map((f) => [placeOf(f), { revision: f.revision, sha256: hash.get(placeOf(f))! }] as const); }
  get view(): Readonly<View> { return this.#view; }
  get now() { return this.#now; }
  listen(f: () => void) { this.#listeners.add(f); return () => { this.#listeners.delete(f); }; }
  #set(change: Partial<View>) { if (this.#closed) return; this.#view = { ...this.#view, ...change }; this.#listeners.forEach((f) => f()); }
  async #shelves() {
    const { bodies } = this.#backing, slots: View["slots"] = {};
    for (const { id } of this.entry.slots ?? []) slots[id] = await bodies.resources(this.home, id);
    this.#set({ slots, presets: await bodies.resources(this.home, PRESETS) });
    if (this.#alive && this.#writable.size) void this.#queue(async () => { if (this.#alive) await this.#notice(this.#alive); }).catch(() => {});
  }
  get #writable() { return new Set((this.entry.slots ?? []).filter((s) => s.writable).map((s) => s.id)); }
  /** Tells the instance what its own places have, when somebody else changed them. */
  async #notice(editor: Editor) {
    const { bodies } = this.#backing, files: FileOf[] = [], blobs: Record<string, Blob> = {}, next = new Map<string, string>();
    for (const slot of this.#writable) for (const r of await bodies.resources(this.home, slot)) {
      const body = await bodies.need(r.sha256), uri = `asset://${r.sha256}`;
      if (!body) continue;
      next.set(r.path, r.sha256);
      blobs[uri] = body;
      files.push({ name: r.path.slice(slot.length + 1), slot, size: r.size, uri });
    }
    if (next.size === this.#told.size && [...next].every(([path, sha256]) => this.#told.get(path) === sha256)) return;
    this.#told = next;
    // It may draw, but an answer that writes could go back and forth between two screens without end.
    const { drawings } = await editor.shelf(files, blobs);
    await this.#take(editor, { actions: [], drawings, next_timer_ms: null });
  }
  /** The place that an action of the plugin names, when it may write there. */
  #placeFor(a: { kind: string; slot?: unknown; name?: unknown }) {
    const slot = this.entry.slots?.find((s) => s.id === a.slot && s.writable);
    if (slot && typeof a.name === "string") return slot;
    this.#port.log("plugin.screen", { plugin: this.entry.id, reason: `${a.kind} is not possible in ${String(a.slot)}` });
  }
  async #write(editor: Editor, a: { kind: string; slot?: unknown; name?: unknown; size?: unknown }) {
    const slot = this.#placeFor(a), { bodies } = this.#backing;
    if (!slot) return;
    const name = a.name as string, size = Number(a.size), path = `${slot.id}/${name}`;
    try {
      // Before anything of it is read.
      if (!(size >= 0) || size > slot.max_bytes) throw new Error(`more than ${slot.max_bytes} bytes`);
      const others = (await bodies.all()).filter((r) => r.home === this.home && r.path !== path && this.#writable.has(r.path.split("/")[0])).reduce((n, r) => n + r.size, 0);
      if (others + size > MOST_WRITTEN) throw new Error(`its own files would have more than ${MOST_WRITTEN >> 20} MB`);
      const body = await editor.body({ name, size, slot: slot.id });
      if (body.size !== size) throw new Error(`${body.size} of ${size} bytes`);
      const { sha256 } = await addToSlot(bodies, this.home, slot, name, body);
      this.#told.set(path, sha256);
      this.#given.set(path, sha256);
      await editor.placed({ name, size, slot: slot.id, uri: `asset://${sha256}` }, body);
    } catch (e) { if (editor.over !== null) throw e; this.#port.say(`${this.entry.about?.name ?? this.entry.id}: ${name}: ${message(e)}`); }
  }
  async #delete(a: { kind: string; slot?: unknown; name?: unknown }) {
    const slot = this.#placeFor(a), { bodies } = this.#backing, row = slot && (await bodies.resources(this.home, slot.id)).find((r) => r.path === `${slot.id}/${a.name}`);
    if (row) { this.#told.delete(row.path); await bodies.drop(row); }
  }

  /** Begins again when the files that were missing are here. */
  async #arrived() {
    const { missing } = this.#view;
    if (!missing.length || !this.#alive) return;
    if ((await Promise.all(missing.map((m) => this.#backing.bodies.get(m.sha256)))).every(Boolean) && this.#view.missing === missing) this.#restart();
  }

  // The instance

  /** Whether the screen needs an instance at all. */
  get lively() { return !!(this.entry.commands?.length || this.entry.canvases?.length); }
  #start(): Promise<Editor> {
    return (this.#editor ??= (async () => {
      const { bodies } = this.#backing, now = this.#now, [module, user] = await Promise.all([this.#backing.module(), this.#backing.user.read().catch(() => undefined)]), descriptor = descriptorOf(module);
      const blobs: Record<string, Blob> = {}, files: FileOf[] = [], missing = await bodies.missing(this.home, now.files, now.slots);
      if (!missing.length) for (const { sha256, ...f } of named(now)) { const body = (await bodies.get(sha256))!, uri = `asset://${sha256}`; blobs[uri] = body; files.push({ ...f, size: body.size, uri }); }
      this.#set({ missing });
      const targets = descriptor.state_targets ?? [], whole = !missing.length && targets.includes("song");
      const state = { ...(whole && now.state && { song: stateBytes(now.state) }), ...(targets.includes("user") && user?.state && { user: stateBytes(user.state) }) };
      const resources = new Map([...this.package.resources].map(([path, body]) => [`plugin://${this.entry.id}/${path}`, body]));
      const editor = new Editor(descriptor, { module, given: { sampleRate: 48000, params: now.params, state, files: whole ? files : [] }, blobs, resources }, this.#backing.thread());
      if (this.#closed) { editor.close(); throw new Error("closed"); }
      this.#alive = editor;
      this.#same = keyOf(now);
      this.#given = new Map(named(now).map((f) => [placeOf(f), f.sha256]));
      this.#params = JSON.stringify(now.params);
      editor.progress = (share, title) => { if (this.#view.running) this.#set({ running: { ...this.#view.running, share, title } }); };
      editor.heard = (sound) => this.#port.heard?.(sound);
      editor.ended = (reason) => { this.#port.log("plugin.screen", { plugin: this.entry.id, reason }); this.#drop(); this.#set({ broken: reason, running: null, drawings: {} }); };
      this.#known = new Map(whole && files.length ? this.#list(await editor.files(), now) : []);
      this.#told = new Map();
      if (this.#writable.size) await this.#notice(editor);
      return editor;
    })().catch((e) => { this.#editor = null; if (!this.#closed && !this.#view.broken) this.#set({ broken: message(e) }); throw e; }));
  }
  /** Ends what the instance has begun: its notes, its edit and its clocks. */
  #drop() {
    this.#timers.forEach(clearTimeout);
    this.#timers.clear();
    if (this.#sounding) { this.#sounding = false; this.#port.hush(); }
    if (this.#open) this.#port.calm();
    this.#open = 0;
    this.#pending = { values: {} };
    this.#events = [];
    this.#editor = this.#alive = null;
  }
  /** Another try after the instance ended. */
  retry() { this.#asked.clear(); this.#set({ broken: null, choices: {} }); }
  close() {
    this.#unlisten();
    const editor = this.#alive;
    this.#drop();
    this.#closed = true;
    editor?.close();
    this.#listeners.clear();
  }
  #queue<T>(f: () => Promise<T>): Promise<T> { const next = this.#last.then(f, f); this.#last = next.catch(() => {}); return next; }

  /** The song has other values: by an edit here, by its text, or by a step back. */
  update(now: Now) {
    this.#now = now;
    if (this.#alive) void this.#queue(() => this.#follow()).catch(() => {});
  }
  async #follow() {
    const editor = this.#alive, now = this.#now;
    if (!editor || this.#open) return;
    const same = keyOf(now), params = JSON.stringify(now.params);
    if (same !== this.#same) {
      const { bodies } = this.#backing;
      // Without a state the plugin has its own. Only a new instance knows that.
      if (!now.state) { this.#restart(); return; }
      const missing = await bodies.missing(this.home, now.files, now.slots);
      this.#set({ missing });
      if (missing.length) { this.#restart(); return; }
      for (const { sha256, ...f } of named(now)) {
        this.#given.set(placeOf(f), sha256);
        if (this.#known.get(placeOf(f))?.sha256 === sha256) continue;
        const body = (await bodies.get(sha256))!;
        await editor.setFile({ ...f, size: body.size, uri: `asset://${sha256}` }, body);
      }
      await editor.setState("song", stateBytes(now.state));
      this.#known = new Map(this.#list(await editor.files(), now));
      this.#same = same;
    }
    if (params !== this.#params) { await editor.parameters(now.params); this.#params = params; this.#parameters(editor.descriptor, now.params); }
    // It draws again with what it has now.
    for (const event of this.#canvases.values()) this.send({ ...event, kind: "resize" });
  }
  #restart(cancelled = false) {
    const editor = this.#alive;
    this.#drop();
    editor?.close(cancelled);
    this.#set({ drawings: {} });
    for (const event of this.#canvases.values()) this.send(event);
  }
  #parameters(d: Descriptor, params: Record<string, Value>) { for (const c of this.#canvases.keys()) this.send({ canvas: c, kind: "parameters", values: d.canvases!.find((x) => x.id === c)!.parameters.flatMap((id) => { const p = d.parameters.find((x) => x.id === id); return p && params[p.path] !== undefined ? [{ parameter_id: id, value: { kind: "numeric", normalized: new Float(normalizedOf(d, p.path, params[p.path])) } }] : []; }) }); }

  // What the instance answers

  async #take(editor: Editor, out: UiOutput, canvas?: string) {
    const allowed = canvas === undefined ? null : new Set(editor.descriptor.canvases!.find((c) => c.id === canvas)?.parameters ?? []);
    for (const a of out.actions) switch (a.kind) {
      case "begin_edit": this.#open++; break;
      case "end_edit": if (this.#open) this.#open--; if (!this.#open) await this.#commit(editor); break;
      case "set_parameters": {
        const ids = (a.values as { parameter_id: number }[]).map((v) => v.parameter_id);
        if (allowed && ids.some((id) => !allowed.has(id))) { this.#port.log("plugin.screen", { plugin: this.entry.id, reason: `${canvas} may not change parameter ${ids.find((id) => !allowed.has(id))}` }); break; }
        Object.assign(this.#pending.values, a.paths);
        if (this.#open) this.#port.preview({ ...this.#pending.values });
        break;
      }
      case "write_file": await this.#write(editor, a); break;
      case "delete_file": await this.#delete(a); break;
      case "state_changed": this.#pending[a.target as Target] = true; break;
      case "note_on": this.#sounding = true; this.#port.note(a.pitch as number, a.velocity as number, canvas !== undefined); break;
      case "note_off": this.#sounding = false; this.#port.hush(); break;
      case "show_menu": this.#port.menu(a.items as { id: number; label: string }[], (id) => this.send({ canvas: canvas ?? null, kind: "menu", id }), canvas); break;
      case "show_view": this.show(a.state as string, a.value as string); break;
      default: this.#port.log("plugin.screen", { plugin: this.entry.id, reason: `${a.kind} is not possible here` });
    }
    if (!this.#open) await this.#commit(editor);
    const drawings = { ...this.#view.drawings };
    for (const d of out.drawings) {
      const wrong = this.entry.canvases?.some((c) => c.id === d.canvas) ? wrongIn(d, (path) => this.package.files.has(`ui/${path}`)) : `there is no canvas ${d.canvas}`;
      if (wrong) this.#port.log("plugin.drawing", { plugin: this.entry.id, canvas: d.canvas, reason: wrong }); else drawings[d.canvas] = d;
    }
    if (out.drawings.length) this.#set({ drawings });
    if (canvas !== undefined) {
      clearTimeout(this.#timers.get(canvas));
      if (out.next_timer_ms !== null && out.next_timer_ms !== undefined) this.#timers.set(canvas, setTimeout(() => this.send({ canvas, kind: "timer" }), Math.max(10, out.next_timer_ms)));
    }
  }
  /** Writes what changed: first the bodies of the files, then the song that names them. */
  async #commit(editor: Editor | null) {
    const { values, song, user, preset } = this.#pending;
    this.#pending = { values: {} };
    if (user && editor) { const state = stateOf(await editor.state("user")); await this.#backing.user.write({ state }).catch((e) => this.#port.say(message(e))); }
    let kept: Kept | undefined;
    if (song && editor) {
      const files: Record<string, string> = {}, slots: SlotFiles = {}, known = new Map<string, { revision: number; sha256: string }>();
      for (const f of await editor.files()) {
        if (f.slot) {
          // It was given to the plugin, or it is one of those in the slot, which a canvas can show and choose.
          const sha256 = this.#given.get(placeOf(f)) ?? this.#view.slots[f.slot]?.find((r) => r.path === placeOf(f))?.sha256;
          if (!sha256) { this.#port.log("plugin.screen", { plugin: this.entry.id, reason: `it never got ${f.slot}/${f.name}` }); continue; }
          (slots[f.slot] ??= {})[f.name] = sha256;
          known.set(placeOf(f), { revision: f.revision, sha256 });
          continue;
        }
        const was = this.#known.get(placeOf(f)), sha256 = was?.revision === f.revision ? was.sha256 : (await this.#backing.bodies.put(await editor.body(f))).sha256;
        files[f.name] = sha256;
        known.set(placeOf(f), { revision: f.revision, sha256 });
      }
      kept = { state: stateOf(await editor.state("song")), files: Object.keys(files).length ? files : null, slots: Object.keys(slots).length ? slots : null };
      this.#known = known;
      // The song will come back with exactly this.
      this.#same = keyOf(kept);
    }
    if (!kept && preset === undefined && !Object.keys(values).length) return;
    if (!await this.#port.edit({ values, ...(kept && { kept }), ...(preset !== undefined && { preset }) }) && kept) { this.#same = "refused"; void this.#queue(() => this.#follow()).catch(() => {}); }
  }

  // The canvases

  canvas(id: string, open: object) { const event = { canvas: id, kind: this.#canvases.has(id) ? "resize" : "open", ...open }; this.#canvases.set(id, { ...event, kind: "open" }); this.send(event); }
  uncanvas(id: string) { if (!this.#canvases.delete(id)) return; clearTimeout(this.#timers.get(id)); if (this.#alive) this.send({ canvas: id, kind: "close" }); }
  /** Events go together while the instance works. Of some kinds only the newest one counts. */
  send(event: any) {
    if (this.#closed || this.#view.broken) return;
    const e = { time_ms: new Float(performance.now()), ...event };
    if (["open", "resize", "parameters", "timer"].includes(e.kind)) { const old = this.#events.findIndex((x) => x.canvas === e.canvas && x.kind === e.kind); if (old >= 0) this.#events.splice(old, 1); }
    this.#events.push(e);
    if (this.#sending) return;
    this.#sending = true;
    void this.#queue(async () => {
      try {
        const editor = await this.#start();
        while (this.#events.length && this.#alive === editor) {
          const { canvas } = this.#events[0], end = this.#events.findIndex((x) => x.canvas !== canvas), some = this.#events.splice(0, end < 0 ? this.#events.length : end);
          await this.#take(editor, await editor.events(some), canvas ?? undefined);
        }
      } finally { this.#sending = false; }
    }).catch((e) => { if (!this.#closed && this.#alive) this.#port.log("plugin.screen", { plugin: this.entry.id, reason: message(e) }); });
  }

  // The parts of the screen

  show(state: string, value: string) {
    if (!this.package.screen?.states[state]?.includes(value) || this.#view.states[state] === value) return;
    this.#set({ states: { ...this.#view.states, [state]: value } });
    void this.#backing.user.write({ view: this.#view.states }).catch(() => {});
  }
  #rows(a: Argument | Given): Resource[] | undefined { return a.kind === "files" ? a.rows : a.kind === "slot" ? this.#view.slots[a.name] ?? [] : undefined; }
  async #call(id: string, args: (Argument | Given)[]) {
    const editor = await this.#start(), blobs: Record<string, Blob> = {}, types = this.entry.commands!.find((c) => c.id === id)!.parameters;
    for (const r of args.flatMap((a) => this.#rows(a) ?? [])) { const body = await this.#backing.bodies.need(r.sha256); if (!body) throw new Error(`${r.path}: the file is still on another device`); blobs[`asset://${r.sha256}`] = body; }
    const list = args.map((a, i) => {
      const rows = this.#rows(a);
      if (rows) return rows.map((r) => { const [slot] = r.path.split("/"), f = { name: r.path.slice(slot.length + 1), slot }; this.#given.set(placeOf(f), r.sha256); return { ...f, size: r.size, uri: `asset://${r.sha256}` }; });
      const v = "value" in a ? a.value : this.#now.params[(a as { name: string }).name];
      return types[i].type === "float" ? new Float(Number(v)) : v;
    });
    return { editor, out: await editor.run(id, list, blobs) };
  }
  /** The choices of a command. It runs again only for other arguments. */
  choices(id: string, args: Argument[]): Choice[] | undefined {
    const key = this.#key(id, args);
    if (!this.#asked.has(key) && !this.#view.broken) {
      this.#asked.add(key);
      void this.#queue(async () => {
        const { out } = await this.#call(id, args), list = out.result;
        if (!Array.isArray(list) || !list.every((c) => typeof c?.value === "string" && typeof c.label === "string")) throw new Error(`${id} gave no choices`);
        const { [id]: _, ...failed } = this.#view.failed;
        this.#set({ choices: { ...this.#view.choices, [key]: list }, failed });
      }).catch((e) => { if (!this.#closed) this.#set({ failed: { ...this.#view.failed, [id]: message(e) } }); });
    }
    return this.#view.choices[key];
  }
  #key(id: string, args: Argument[]) { return JSON.stringify([id, ...args.map((a) => (a.kind === "slot" ? (this.#view.slots[a.name] ?? []).map((r) => [r.path, r.sha256]) : "value" in a ? a.value : this.#now.params[a.name]))]); }

  /** Does the steps of a button in order, and the rest not when one fails. All changes are one step back. */
  async run(steps: Step[]) {
    // What needs nothing from the plugin comes at once, as a sound may only begin while the user presses.
    const from = steps.findIndex((s) => s.kind !== "show" && s.kind !== "play");
    for (const s of from < 0 ? steps : steps.slice(0, from)) void this.#step(s);
    if (from < 0) return;
    if (steps.some((s) => s.kind === "run")) this.#port.attend?.();
    steps = steps.slice(from);
    for (const s of steps) if (s.kind === "import") { if (!await this.import(s.slot)) return; }
    await this.#queue(async () => {
      this.#open++;
      try { for (const s of steps) if (!await this.#step(s)) break; }
      finally { this.#open = Math.max(0, this.#open - 1); }
      if (!this.#open) await this.#commit(this.#alive);
    }).catch((e) => { if (!this.#closed) this.#port.say(message(e)); });
    if (steps.some((s) => s.kind === "save_preset")) await this.savePreset();
  }
  async #step(s: Step): Promise<boolean> {
    if (s.kind === "set") this.#pending.values[s.parameter] = s.value;
    else if (s.kind === "reset") this.#pending.values[s.parameter] = this.usual(s.parameter);
    else if (s.kind === "show") this.show(s.state, s.value);
    else if (s.kind === "play") this.#port.note(s.pitch, 0.8, false);
    else if (s.kind === "preset") this.#pending.preset = s.name;
    else if (s.kind === "run" || s.kind === "save" || s.kind === "copy") return this.#command(s.command, s.args, s.kind === "save" ? s.slot : undefined, s.kind === "copy");
    return true;
  }
  async #command(id: string, args: Argument[], slot?: string, copy = false): Promise<boolean> {
    const { [id]: _, ...failed } = this.#view.failed;
    this.#set({ running: { id, share: null, title: "" }, failed });
    try {
      const { editor, out } = await this.#call(id, args);
      if (slot !== undefined) {
        const file = (await editor.files()).find((f) => f.name === out.result);
        if (!file) throw new Error(`${id} gave no file`);
        await this.#keep(slot, file.name, await editor.body(file));
      }
      if (copy) await this.#port.copy(String(out.result ?? ""));
      await this.#take(editor, out);
      return true;
    } catch (e) {
      if (!(e as { cancelled?: boolean }).cancelled && !this.#closed) { this.#set({ failed: { ...this.#view.failed, [id]: message(e) } }); this.#port.say(`${id}: ${message(e)}`); }
      return false;
    } finally { this.#set({ running: null }); }
  }
  /** Runs a command without a screen and gives its result. All that it changes is one edit. One that writes or deletes files of the user changes nothing, and nothing sounds. */
  ask(id: string, args: Given[]): Promise<unknown> {
    return this.#queue(async () => {
      await this.#start();
      if (this.#view.missing.length) throw new Error(`files are missing: ${this.#view.missing.map((m) => m.name).join(", ")}`);
      const { editor, out } = await this.#call(id, args);
      if (out.actions.some((a) => a.kind === "write_file" || a.kind === "delete_file")) throw new Error("this command writes or deletes files, which only the user may do in the screen of the plugin");
      this.#open++;
      try { await this.#take(editor, { actions: out.actions.filter((a) => a.kind === "set_parameters" || (a.kind === "state_changed" && a.target === "song")), drawings: [], next_timer_ms: null }); }
      finally { this.#open = Math.max(0, this.#open - 1); }
      await this.#commit(editor);
      return out.result;
    });
  }
  cancel() { if (this.#view.running && this.#alive && !this.#alive.cancel()) this.#restart(true); }
  /** What a parameter has without a word in the song. */
  usual(path: string): Value { return (this.#now.preset !== undefined ? this.entry.presets[this.#now.preset]?.[path] : undefined) ?? this.entry.parameters.find((p) => p.path === path)!.default; }

  holds(c: Condition, width: number, height: number): boolean {
    if (c.kind === "and") return c.of.every((x) => this.holds(x, width, height));
    if (c.kind === "or") return c.of.some((x) => this.holds(x, width, height));
    if (c.kind === "not") return !this.holds(c.of, width, height);
    if (c.kind === "empty") return !this.#view.slots[c.name]?.length;
    if (c.kind === "missing") return !!this.entry.slots?.find((s) => s.id === c.name)?.required && !this.#view.slots[c.name]?.length;
    if (c.kind === "running") return this.#view.running?.id === c.name;
    if (c.kind === "failed") return c.name in this.#view.failed;
    if ("of" in c || !("name" in c)) return false;
    const { compare, value: w = false } = c as Extract<Condition, { kind: "state" }>, v = c.kind === "state" ? this.#view.states[c.name] : c.kind === "view" ? (c.name === "height" ? height : width) : this.#now.params[c.name];
    return compare === undefined ? !!v : compare === "==" ? v === w : compare === "!=" ? v !== w : compare === "<" ? v < w : compare === "<=" ? v <= w : compare === ">" ? v > w : v >= w;
  }

  // Files of the user and presets

  async #keep(slot: string, name: string, body: Blob) {
    let last = -1;
    const set = (share: number) => {
      const pct = Math.floor(share * 100);
      if (pct === last) return;
      last = pct;
      this.#set({ uploading: { ...this.#view.uploading, [slot]: { name, share } } });
    };
    set(0);
    try {
      await addToSlot(this.#backing.bodies, this.home, this.entry.slots!.find((x) => x.id === slot)!, name, body, set);
      await this.#shelves();
    } finally {
      const next = { ...this.#view.uploading };
      delete next[slot];
      this.#set({ uploading: next });
    }
  }
  async import(slot: string, files?: File[]): Promise<boolean> {
    const s = this.entry.slots!.find((x) => x.id === slot)!;
    try { const list = files ?? await this.#port.pick(s.extensions, s.max_count > 1); for (const f of list) await this.#keep(slot, f.name, f); return list.length > 0; }
    catch (e) { this.#port.say(message(e)); return false; }
  }
  drop(row: Resource) { return this.#backing.bodies.drop(row); }

  async savePreset(name?: string) {
    const chosen = name ?? await this.#port.name(this.#now.preset ?? "");
    if (!chosen) return;
    try {
      const { bodies } = this.#backing, { params, state, files, slots } = this.#now;
      const used: Used[] = Object.entries(this.#view.slots).flatMap(([slot, list]) => list.map((r) => ({ slot, name: r.path.slice(slot.length + 1), sha256: r.sha256 })));
      await bodies.keep(this.home, presetPath(chosen), new Blob([writePreset(this.entry, chosen, params, { state, files, slots }, used)]));
    } catch (e) { this.#port.say(message(e)); }
  }
  async #read(row: Resource): Promise<PresetFile> { return readPreset(this.entry, await this.#backing.bodies.bytes(row.sha256)); }
  async usePreset(row: Resource) {
    try {
      const { preset, values, state, files, slots, used } = await this.#read(row), gone = (await this.#backing.bodies.missing(this.home, files, slots)).map((m) => m.name);
      for (const u of used) if (!gone.includes(u.name) && !this.#view.slots[u.slot]?.some((r) => r.sha256 === u.sha256)) gone.push(u.name);
      await this.#port.edit({ whole: true, preset: preset ?? null, values, kept: { state: state ?? null, files: files ?? null, slots: slots ?? null } });
      if (gone.length) this.#port.say(`${row.path.slice(8)}: ${gone.join(", ")}`);
    } catch (e) { this.#port.say(message(e)); }
  }
  async renamePreset(row: Resource, name: string) {
    try {
      const { bodies } = this.#backing, p = await this.#read(row), base = p.preset === undefined ? {} : this.entry.presets[p.preset];
      const all = Object.fromEntries(this.entry.parameters.map((q) => [q.path, p.values[q.path] ?? base[q.path] ?? q.default])), path = presetPath(name);
      await bodies.keep(this.home, path, new Blob([writePreset(this.entry, name, all, p, p.used)]));
      if (path !== row.path) await bodies.drop(row);
    } catch (e) { this.#port.say(message(e)); }
  }
  /** A preset from a file. One for another plugin is refused. */
  async importPresets() {
    try {
      for (const f of await this.#port.pick(["soraotopreset"], true)) { const { name } = readPreset(this.entry, new Uint8Array(await f.arrayBuffer())); await this.#backing.bodies.keep(this.home, presetPath(name), f); }
    } catch (e) { this.#port.say(message(e)); }
  }
  presetFile(row: Resource) { return this.#backing.bodies.get(row.sha256); }
}
