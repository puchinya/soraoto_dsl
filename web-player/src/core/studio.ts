// The files that are open: which song and which shared module, and when what changes is kept.
import { parse } from "../../../engine/compiler/parser.ts";
import { addDefinition, addImport, definitions, importsOf, removeDefinition, removeImport, renameImport, withNeeds } from "../edit/definitions.ts";
import { type Change, patch, refuse, textOf } from "../edit/text.ts";
import { Document } from "./document.ts";
import { type Kept, type Library, type ModuleRow, type SongRow, retitled, titleOf } from "./library.ts";
import { type Session, messageOf } from "./session.ts";

export interface Sample { id: string; title: string; category: string; style?: string; tempo?: number; file: string }
export interface Desk {
  /** The published songs, or null before they are there. */
  samples: readonly Sample[] | null;
  song: SongRow | null;
  /** The sample that is open and was not changed yet. */
  sample: string | null;
  module: ModuleRow | null;
  /** What the browser has of the open files. */
  saved: "kept" | "waiting" | "sample" | "failed";
}
export interface Reader {
  /** Reads a file of the published songs. */
  read(file: string): Promise<string>;
}
/** A song to begin with. */
export const BLANK = `title: "New Song"
tempo: 120
meter: 4/4
key: C.major

track Keys {
  sound: SoraotoSynth.concert_grand
}

track Drums {
  sound: SoraotoDrums.pop
}

bus Hall {
  effects {
    Reverb.hall { mix: 1.0 }
  }
}

master {
  effects {
    Limiter { ceiling: -1db }
  }
}

section A 8 {
}
`;
/** Milliseconds without a change before the browser writes, and between two earlier texts that keep themselves. */
const PAUSE = 500, VERSION = 5 * 60_000;

interface Open<T extends Kept> { row: T; document: Document; timer?: ReturnType<typeof setTimeout>; stop(): void }

export class Studio {
  readonly session: Session;
  readonly library: Library;
  #reader: Reader;
  #desk: Desk = { samples: null, song: null, sample: null, module: null, saved: "kept" };
  #listeners = new Set<(desk: Desk) => void>();
  #song: Open<SongRow> | null = null;
  #module: Open<ModuleRow> | null = null;
  #version = 0;
  #writing: Promise<unknown> = Promise.resolve();
  /** Lets go of what can be made again, when the browser has no room for a song. True when there was some. The page sets it. */
  makeRoom: () => Promise<boolean> = async () => false;

  constructor(session: Session, library: Library, reader: Reader) {
    this.session = session;
    this.library = library;
    this.#reader = reader;
    library.listen((_, what, id, far) => {
      if (!far) return;
      if (what === "songs" && this.#song && id === this.#song.row.id) this.#arrived(this.#song, library.song(id));
      if (what === "modules" && this.#module && id === this.#module.row.id) this.#arrived(this.#module, library.shelf.modules.find((m) => m.id === id));
      else if (what === "modules") session.moduleChanged();
    });
  }
  get desk() { return this.#desk; }
  listen(listener: (desk: Desk) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #set(change: Partial<Desk>) { this.#desk = { ...this.#desk, ...change }; this.#listeners.forEach((f) => f(this.#desk)); }
  /** The text of the module that is open beside the song. */
  get moduleDocument() { return this.#module?.document ?? null; }
  /** What an import reads. The editor may be ahead of the browser. */
  textOfModule(name: string) { return this.#module?.row.name === name ? this.#module.document.text : this.library.module(name)?.text; }

  async start() {
    await this.library.open();
    this.samplesRead = this.loadSamples();
  }
  /** Settles when the list of samples was read, or could not be. */
  samplesRead: Promise<void> = Promise.resolve();
  async loadSamples() {
    try { this.#set({ samples: JSON.parse(await this.#reader.read("index.json")).songs ?? [] }); }
    catch (e) { this.#set({ samples: [] }); this.session.say("error", "status.songsFailed", { message: messageOf(e) }); }
  }
  async sampleText(id: string) {
    const sample = this.#desk.samples?.find((s) => s.id === id) ?? refuse("gone", id), text = await this.#reader.read(sample.file);
    if (/^\s*<(?:!doctype\s+)?html\b/i.test(text)) throw new Error(`${sample.file} is a page, not a song`);
    return text;
  }

  // Keeping

  #watch<T extends Kept>(open: Open<T>, changed: (typing: boolean) => void) {
    open.stop = open.document.listen((trs) => {
      if (!trs.some((t) => t.docChanged)) return;
      clearTimeout(open.timer);
      open.timer = setTimeout(() => void this.flush(), PAUSE);
      this.#set({ saved: "waiting" });
      changed(trs.some((t) => t.isUserEvent("input") || t.isUserEvent("delete")));
    });
    return open;
  }
  /** Writes what has changed. A page that goes away calls this, too. */
  flush() {
    clearTimeout(this.#song?.timer);
    clearTimeout(this.#module?.timer);
    return (this.#writing = this.#writing.then(() => this.#flush()));
  }
  async #flush(again = false): Promise<void> {
    const song = this.#song, module = this.#module;
    try {
      if (module && module.document.text !== module.row.text) { const row = await this.library.write("modules", module.row, module.document.text); module.row = row; if (this.#module === module) this.#set({ module: row }); }
      if (song && song.document.text !== song.row.text) {
        const { row } = song, text = song.document.text;
        song.row = await this.library.write("songs", row, text);
        if (Date.now() - this.#version > VERSION) { this.#version = Date.now(); await this.library.keepVersion(song.row.id, row.text); }
        if (song.row.id !== row.id && row.rev) { this.session.say("error", "status.twoTabs", { title: titleOf(song.row) }); if (song.document.text === text) song.document.replace(song.row.text); }
        if (this.#song === song) this.#set({ song: song.row, sample: null });
      }
      if (this.#desk.saved === "waiting" && song === this.#song && (!song || song.document.text === song.row.text)) this.#set({ saved: this.#desk.sample ? "sample" : "kept" });
    } catch (e) {
      if (!again && await this.makeRoom()) return this.#flush(true);
      this.#set({ saved: "failed" }); this.session.say("error", "status.notKept", { message: messageOf(e) });
    }
  }
  /** Another tab or another device wrote an open file. */
  #arrived<T extends Kept>(open: Open<T>, row: T | undefined) {
    // A song that is recorded stays as it is until then.
    if (this.session.state.recording) { const end = this.session.listen(({ recording }) => { if (!recording) { end(); if (open === (this.#song as unknown) || open === (this.#module as unknown)) this.#arrived(open, row); } }); return; }
    if (!row || row.gone) { if (open === (this.#song as unknown)) void this.closeSong(); else void this.closeModule(); return; }
    const mine = open.document.text !== open.row.text;
    // With an edit of its own, this tab writes another file instead.
    if (mine) return;
    open.row = row;
    if (open.document.text !== row.text) { open.document.replace(row.text); this.session.say("", "status.arrived"); }
    this.#set({ song: this.#song?.row ?? null, module: this.#module?.row ?? null, saved: this.#desk.saved === "waiting" ? "kept" : this.#desk.saved });
  }

  // Songs

  async #open(row: SongRow, sample: string | null) {
    await this.flush();
    this.#song?.stop();
    const document = new Document(row.text);
    this.#song = this.#watch({ row, document, stop() {} }, () => {});
    this.#version = 0;
    this.#set({ song: row, sample, saved: sample ? "sample" : "kept" });
    await this.session.open(document);
    if (sample) return;
    await this.library.setDevice({ last: row.id }).catch(() => {});
  }
  async openSong(id: string) {
    const row = this.library.song(id);
    if (!row || this.session.held() || this.session.busy) return;
    await this.#open(row, null);
  }
  /** A sample becomes a song of the user with its first change. */
  async openSample(id: string) {
    if (this.session.held() || this.session.busy) return;
    try { await this.#open(this.library.draft(await this.sampleText(id)), id); }
    catch (e) { this.session.say("error", "status.loadFailed", { message: messageOf(e) }); }
  }
  /** Keeps a text as a new song and opens it. */
  async addSong(text: string, title = titleOf(this.library.draft(text)), like?: Parameters<Library["addSong"]>[2]) {
    if (this.session.held() || this.session.busy) return;
    try { const free = this.library.freeTitle(title || "New Song"); await this.#open(await this.library.addSong(free === title ? text : retitled(text, free), undefined, like), null); }
    catch (e) { this.session.say("error", "status.notKept", { message: messageOf(e) }); }
  }
  async closeSong() {
    if (this.session.held()) return;
    this.#song?.stop();
    clearTimeout(this.#song?.timer);
    this.#song = null;
    this.#set({ song: null, sample: null, saved: "kept" });
    await this.session.open(null, this.#module?.row.name);
  }
  async renameSong(row: SongRow, title: string) {
    if (row.id === this.#song?.row.id) { if (this.session.held()) return; this.#song.document.replace(retitled(this.#song.document.text, title)); return; }
    await this.library.write("songs", row, retitled(row.text, title));
  }
  async trash(table: "songs" | "modules", row: Kept) {
    if (this.session.held()) return;
    await this.flush();
    await this.library.trash(table, (table === "songs" ? this.library.song(row.id) : row) ?? row);
    if (row.id === this.#song?.row.id) await this.closeSong();
    if (row.id === this.#module?.row.id) await this.closeModule();
    if (table === "modules") this.session.moduleChanged();
  }
  /** Goes back to an earlier text. Undo comes back from it. */
  async goBack(text: string) {
    if (!this.#song || this.session.held()) return;
    await this.flush();
    await this.library.keepVersion(this.#song.row.id, this.#song.document.text, undefined);
    this.#song.document.replace(text);
  }
  /** What the reader asks for: writes now, and keeps this text in the history. A sample becomes a song. */
  async save() {
    const { sample } = this.#desk;
    if (sample !== null && this.#song?.document.text === this.#song?.row.text) { await this.addSong(this.#song!.document.text); return; }
    await this.flush();
    if (this.#song && this.#desk.saved === "kept") { await this.library.keepVersion(this.#song.row.id, this.#song.document.text); this.session.say("ok", "said.saved"); }
  }
  /** The open song as one that the browser keeps. A sample becomes one. */
  async own(): Promise<SongRow | null> {
    await this.flush();
    if (this.#song && this.#desk.sample !== null) await this.addSong(this.#song.document.text);
    return this.#desk.sample === null ? this.#song?.row ?? null : null;
  }
  async nameVersion(name: string) { if (this.#song) { await this.flush(); await this.library.keepVersion(this.#song.row.id, this.#song.document.text, name); } }

  // Shared modules

  async openModule(id: string) {
    const row = this.library.shelf.modules.find((m) => m.id === id);
    if (!row || row.id === this.#module?.row.id) return;
    await this.closeModule();
    this.#module = this.#watch({ row, document: new Document(row.text), stop() {} }, (typing) => this.session.moduleChanged(typing));
    this.#set({ module: row });
    if (!this.#song) await this.session.open(null, row.name);
  }
  async closeModule() {
    if (!this.#module) return;
    await this.flush();
    this.#module.stop();
    this.#module = null;
    this.#set({ module: null });
    if (!this.#song) await this.session.open(null);
  }
  async addModule(name: string, text = "") { const row = await this.library.addModule(name, text); await this.openModule(row.id); return row; }
  async renameModule(row: ModuleRow, name: string) {
    await this.flush();
    const open = [this.#song?.row.id, this.#module?.row.id], from = row.name;
    const now = this.library.shelf.modules.find((m) => m.id === row.id) ?? row, to = await this.library.renameModule(now, name, (id) => open.includes(id));
    this.#renameOpen(from, to);
  }
  /** Another device gave a module another name. */
  async moduleRenamed(from: string, to: string) {
    await this.flush();
    const open = [this.#song?.row.id, this.#module?.row.id];
    await this.library.renameImports(from, to, (id) => open.includes(id));
    this.#renameOpen(from, to);
    await this.flush();
  }
  #renameOpen(from: string, to: string) {
    if (this.#module) { this.#module.row = this.library.shelf.modules.find((m) => m.id === this.#module!.row.id) ?? this.#module.row; this.#set({ module: this.#module.row }); }
    for (const document of [this.#module?.document, this.#song?.document]) { const changes = document && renameImport(parse(document.text).file, from, to); if (changes?.length) document!.change(changes); }
    this.session.moduleChanged();
  }
  /** The names that the open song reads, also through other modules. */
  used(): Set<string> {
    const out = new Set<string>(), read = (text: string) => { for (const i of importsOf(parse(text).file)) { const name = i.file.value.replace(/^\.\//, ""); if (!out.has(name)) { out.add(name); read(this.textOfModule(name) ?? ""); } } };
    if (this.#song) read(this.session.state.source);
    return out;
  }
  use(name: string) { return this.session.edit((source, file) => addImport(source, file, name), { said: { key: "said.imported", values: { name } } }); }
  unuse(name: string) { return this.session.edit((source, file) => removeImport(source, file, name), { said: { key: "said.unimported", values: { name } } }); }
  /** Moves a definition with what it needs into a module, and lets the song import it. */
  async share(name: string, row: ModuleRow) {
    const { source, file } = this.session.state, d = definitions(file).all.find((x) => x.name === name && !x.section);
    if (!d) return;
    const needs = withNeeds(file, d), was = this.textOfModule(row.name) ?? "";
    let text = was;
    for (const n of needs) if (!definitions(parse(text).file).all.some((x) => x.name === n.name)) text = patch(text, addDefinition(text, parse(text).file, textOf(source, n.node)));
    await this.openModule(row.id);
    this.#module!.document.replace(text);
    const failed = await this.session.edit((s, f) => {
      let changes: Change[] = addImport(s, f, row.name);
      for (const n of needs) { const mine = definitions(f).all.find((x) => x.name === n.name && !x.section)!; changes = [...changes, ...removeDefinition(s, { ...mine, uses: [] })]; }
      return changes;
    }, { said: { key: "said.shared", values: { name, module: row.name } } });
    if (failed) this.#module!.document.undo();
  }
  /** The texts to save beside a song. */
  parts(text: string): { name: string; text: string }[] {
    const out = new Map<string, string>(), read = (t: string) => { for (const i of importsOf(parse(t).file)) { const name = i.file.value.replace(/^\.\//, ""), part = this.textOfModule(name); if (part !== undefined && !out.has(name)) { out.set(name, part); read(part); } } };
    read(text);
    return [...out].map(([name, t]) => ({ name, text: t }));
  }
}
