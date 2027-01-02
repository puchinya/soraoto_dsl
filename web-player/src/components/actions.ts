// What the menus, the buttons and the keys do with songs, tracks, sections and clips.
import { i18n } from "../i18n/index.ts";
import type { Messages } from "../i18n/ja.ts";
import { crcOf, filesIn, pack } from "../../../engine/ui/archive.ts";
import { bodies, library, materials, session, studio, sync, users } from "../core/page.ts";
import { type Kept, type ModuleRow, type SongRow, retitled, titleOf } from "../core/library.ts";
import { BLANK } from "../core/studio.ts";
import { inTurn } from "../edit/check.ts";
import { SLOTS } from "../edit/state.ts";
import { addBus, addMaster, addSection, addTrack, clipText, copySection, copyTrack, emptyClip, freshName, moveBy, removeChannel, removeSection, rename, setClip, setSteps, steps, type NameKind, type Step } from "../edit/structure.ts";
import { linearized, sameSound } from "../edit/linear.ts";
import { type Change, Refused, refuse } from "../edit/text.ts";
import { type Song, partIn, sectionOf } from "../edit/tree.ts";
import { type Entry, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import type { Operation } from "../core/session.ts";
import { type Gone, removeUnfit } from "../edit/mix.ts";
import { AUDIO, FOLDER } from "../core/material/materials.ts";
import { isAudio, nameOfAsset, useAudio } from "./audioActions.ts";
import { type Placed, addPlugins, mySounds, soundFrom, withSound } from "./pluginActions.ts";
import { canOpen, chooseFiles, openDrive } from "./choose.ts";
import { CLIENT } from "../core/sync/client.ts";
import type { Chosen } from "../core/sync/drive.ts";
import { keysOn } from "./keys.ts";
import { STARTERS, soundLabel, soundWord } from "./sounds.ts";

export const t = (key: string, values: Record<string, unknown> = {}) => i18n.global.t(key, values);
export const APPLE = /Mac|iPhone|iPad/.test(navigator.platform);
/** `Mod+Z` as this computer writes it. */
export const keysText = (keys: string) => keysOn(keys, APPLE);
const plain = (name: string) => name.replace(/[\\/:*?"<>|]/g, "_");
export const said = (key: keyof Messages["said"], values?: Record<string, string | number>) => ({ key: `said.${key}` as const, ...(values && { values }) });

/** Clips that were copied: how far each one is from the first, and its text. */
interface Copied { row: number; column: number; text: string; chords: boolean; lanes: boolean }
let copied: { clips: Copied[]; notes?: undefined } | null = null;
export const cell = (section: string, track: string | null) => `${section}/${track ?? ""}`;
const clipAt = (key: string): [string, string | null] => { const at = key.indexOf("/"); return [key.slice(0, at), key.slice(at + 1) || null]; };

export function useActions() {
  const desk = useDesk(), files = useLibrary(), store = useSession(), audio = useAudio();

  // Songs
  const newSong = () => studio.addSong(retitled(BLANK, t("song.untitled")));
  const pickFile = () => void chooseFiles({ endings: [".soraoto", ".txt", ".zip", ".wasm", ".soraotoplug", ".wav", ".wave", ".flac", ".wv"], types: "text/plain", many: true, known: openKnown }).then(takeFiles);
  /** Opens what the sync has here already, so that no second one comes. */
  async function openKnown({ kind, id }: NonNullable<Chosen["own"]>, name: string) {
    const look = () => (kind === "song" ? library.shelf.songs : kind === "module" ? library.shelf.modules : []).find((r) => r.id === id && !r.gone);
    // Right after signing in, it may still be on its way.
    if (!look()) await sync.run();
    if (!look()) return false;
    if (kind === "song") await openSong(id); else await openModule(id);
    session.say("ok", "pick.opened", { name: name.replace(/\.soraoto$/, "") });
    return true;
  }
  /** Songs become songs. A file without a section is a shared module. */
  async function takeFiles(list: File[]) {
    const all: { file: File; audio?: { path: string; body: Blob }[] }[] = [], sounds = list.filter(isAudio);
    if (sounds.length) await audio.take(sounds);
    // The files of a song go first, so that they are there when it opens.
    for (const f of list) {
      if (isAudio(f)) continue;
      if (/\.(wasm|soraotoplug)$/i.test(f.name)) { await addPlugins([f]); continue; }
      if (!/\.zip$/i.test(f.name)) { all.push({ file: f }); continue; }
      try { all.push(...await unpacked(f)); }
      catch (e) { session.say("error", "status.loadFailed", { message: e instanceof Error ? e.message : String(e) }); }
    }
    for (const { file: f, audio: with_ = [] } of all) {
      const text = await f.text();
      if (/^\s*section\s/m.test(text)) { await studio.addSong(text, titleOf({ text } as Kept) || f.name.replace(/\.\w+$/, ""), with_.length ? (song) => bring(song, with_) : undefined); desk.welcome = false; }
      else { const row = await library.addModule(f.name.replace(/(\.soraoto)?(\.txt)?$/, ".soraoto"), text); session.say("ok", "said.moduleTaken", { name: row.name }); }
    }
  }
  /** The songs and modules of a ZIP, each with the audio files beside it. A ZIP that Google Drive makes of a folder has everything in that folder. Files of plugins go to the others of their kind. */
  async function unpacked(zip: File) {
    const inside = (await filesIn(zip)).map((f) => ({ ...f, path: f.path.normalize("NFC") })).filter((f) => !/(^|\/)(__MACOSX\/|\.[^/]*$)/.test(f.path)), out: { file: File; audio: { path: string; body: Blob }[] }[] = [];
    const texts = inside.filter((f) => !f.path.includes("/") ? !AUDIO.test(f.path) : /\.soraoto$/.test(f.path) && !f.path.includes(".soraoto.files/")), used = new Set(texts);
    for (const { path, body } of texts) {
      const home = path.slice(0, path.lastIndexOf("/") + 1), audio = inside.filter((f) => f.path.startsWith(home + FOLDER) && !f.path.slice(home.length + FOLDER.length).includes("/"));
      for (const f of audio) used.add(f);
      out.push({ file: new File([body], path.slice(home.length)), audio: audio.map((f) => ({ path: f.path.slice(home.length), body: f.body })) });
    }
    for (const f of inside) if (!used.has(f)) await bodies.put(f.body);
    return out;
  }
  /** Audio files that cannot be read are left out. The song then says which ones it misses. */
  async function bring(song: string, list: readonly { path: string; body: Blob }[]) { for (const { path, body } of list) await materials.restore(song, path, body).catch(() => {}); }
  const saveText = (name: string, text: string) => saveBlob(name, new Blob([text], { type: "text/plain" }));
  function saveBlob(name: string, body: Blob) { const url = URL.createObjectURL(body), a = document.createElement("a"); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500); }
  /** With the shared modules beside it. A song with audio files, or one that names files of plugins, goes into a ZIP with all of them (spec §70.6). */
  async function saveSong(text: string, title: string, song?: string) {
    const name = plain(title || t("song.untitled")), parts = studio.parts(text), files = new Map([text, ...parts.map((p) => p.text)].flatMap((x) => [...x.replace(SLOTS, "").matchAll(/("(?:[^"\\]|\\.)*"):\s*"sha256:([0-9a-f]{64})"/g)].map(([, file, sha256]) => [sha256, JSON.parse(file) as string] as const)));
    const sounds = song === undefined ? [] : library.assetsOf(song);
    if (!files.size && !sounds.length) { saveText(`${name}.soraoto`, text); parts.forEach((p, i) => setTimeout(() => saveText(plain(p.name), p.text), 300 * (i + 1))); return; }
    const list: { path: string; body: Blob }[] = [{ path: `${name}.soraoto`, body: new Blob([text]) }, ...parts.map((p) => ({ path: plain(p.name), body: new Blob([p.text]) }))], gone: string[] = [];
    for (const [sha256, file] of files) { const body = await bodies.get(sha256), folder = `${name}.soraoto.files/`; if (!body) gone.push(file); else list.push({ path: list.some((l) => l.path === folder + file) ? `${folder}${sha256.slice(0, 8)}/${file}` : folder + file, body }); }
    for (const a of sounds) { const body = await materials.body(a); if (body) list.push({ path: a.path, body }); else gone.push(nameOfAsset(a)); }
    saveBlob(`${name}.soraoto.zip`, pack(await Promise.all(list.map(async (l) => ({ ...l, crc: await crcOf(l.body) })))));
    if (gone.length) session.say("error", "status.filesMissing", { plugin: title, names: gone.join(", ") });
  }
  async function askName(title: string, value: string, check?: (name: string) => string | null) { const got = await desk.ask({ title, ok: t("ask.ok"), fields: [{ name: "name", label: t("ask.name"), value }], check: ({ name }) => (name.trim() ? check?.(name.trim()) ?? null : t("ask.empty")) }); return got?.name.trim(); }
  async function renameSong(row: SongRow, title: string) { const next = await askName(t("song.rename"), title); if (next) await studio.renameSong(row, next); }
  const isOpen = (row: Kept) => row.id === files.open.song?.id && files.open.sample === null;
  const textOfSong = (row: SongRow) => (isOpen(row) ? desk.source : row.text);
  const goneMenu = (table: "songs" | "modules", row: Kept, name: string): (Entry | null)[] => [
    { label: t("menu.restore"), run: () => void library.restore(table, row) }, null,
    { label: t("menu.erase"), red: true, async run() { if (await desk.ask({ title: t("ask.erase", { name }), text: t("ask.eraseText"), ok: t("ask.eraseOk"), red: true, fields: [] })) await library.erase(table, row); } },
  ];
  function songMenu(row: SongRow, at: MouseEvent | HTMLElement) {
    const title = titleOf(row), open = isOpen(row);
    if (row.gone) return desk.openMenu(at, goneMenu("songs", row, title));
    desk.openMenu(at, [
      { label: t("menu.open"), off: open, run: () => void openSong(row.id) }, { label: t("song.rename"), run: () => void renameSong(row, title) },
      { label: t("menu.duplicate"), run: () => void studio.addSong(textOfSong(row), t("song.copyOf", { title }), row.id) }, null,
      { label: t("menu.saveFile"), run: () => void saveSong(textOfSong(row), title, row.id) },
      ...(CLIENT ? [{ label: t("sync.showSong"), off: !canOpen(row.id), run: () => openDrive(row.id) }] : []),
      ...(open ? exportMenu() : []),
      ...(open ? [null, { label: t("menu.history"), run: () => { desk.history = true; } }, { label: t("menu.nameVersion"), run: () => void nameVersion() }] : []), null,
      { label: t("menu.trash"), red: true, run: () => void studio.trash("songs", row) },
    ]);
  }
  const nameVersion = async () => { const name = await askName(t("menu.nameVersion"), t("history.good")); if (name) { await studio.nameVersion(name); session.say("ok", "said.versionKept", { name }); } };
  /** Nothing is exported while the song plays. The menu follows that also while it is open. */
  const exportMenu = (): (Entry | null)[] => {
    const midi = (label: string, garageBand = false): Entry => ({ label, get off() { return !store.idle || !store.state.made; }, run: () => void session.exportMidi(garageBand) });
    const audio = (label: string, what: "song" | "stems"): Entry => ({ label, get off() { return !store.canPlay || !store.state.made; }, run: () => { desk.exporting = what; } });
    return [audio(t("tools.audio"), "song"), audio(t("tools.stems"), "stems"), midi(t("tools.midi")), midi(t("tools.garageBand"), true)];
  };
  const fileMenu = (at: HTMLElement) => desk.openMenu(at, [{ label: t("menu.keep"), keys: "Mod+S", run: () => void studio.save() }, { label: t("menu.saveFile"), keys: "Shift+Mod+S", run: () => void saveSong(desk.source, desk.title, files.open.song?.id) }, null, ...exportMenu()]);
  async function openSong(id: string) { await session.stop(); await studio.openSong(id); desk.welcome = false; }
  async function openSample(id: string) { await session.stop(); await studio.openSample(id); desk.welcome = false; }

  // Shared modules
  const checkModule = (row?: ModuleRow) => (name: string) => { const next = /\.soraoto$/.test(name) ? name : `${name}.soraoto`; return /[\\:*?"<>|]|^\.?\.?\/|\/\/|\.\.\//.test(next) ? t("refused.name", { detail: name }) : library.freeModule(name, row?.id) !== next ? t("refused.taken", { detail: next }) : null; };
  async function newModule() { const name = await askName(t("modules.add"), "riffs", checkModule()); if (!name) return; await studio.addModule(name); desk.front = "module"; }
  async function openModule(id: string) { await studio.openModule(id); desk.front = "module"; desk.narrow = "source"; if (!files.device.source) void desk.device({ source: true }); }
  function moduleMenu(row: ModuleRow, at: MouseEvent | HTMLElement) {
    if (row.gone) return desk.openMenu(at, goneMenu("modules", row, row.name));
    const text = studio.textOfModule(row.name) ?? row.text, used = studio.used().has(row.name);
    desk.openMenu(at, [
      { label: t("menu.open"), run: () => void openModule(row.id) }, used ? { label: t("modules.unuse"), off: !files.open.song, run: () => void studio.unuse(row.name) } : { label: t("modules.use"), off: !files.open.song, run: () => void studio.use(row.name) }, null,
      { label: t("menu.rename"), async run() { const name = await askName(t("menu.rename"), row.name.replace(/\.soraoto$/, ""), checkModule(row)); if (name) await studio.renameModule(row, /\.soraoto$/.test(name) ? name : `${name}.soraoto`); } },
      { label: t("menu.duplicate"), run: () => void library.addModule(row.name, text) }, { label: t("menu.saveFile"), run: () => saveText(plain(row.name), text) }, null,
      { label: t("menu.trash"), red: true, async run() { const users = library.users(row.name).length; if (!users || await desk.ask({ title: t("ask.trashModule", { name: row.name }), text: t("ask.trashModuleText", { n: users }), ok: t("menu.trash"), red: true, fields: [] })) await studio.trash("modules", row); } },
    ]);
  }

  // Tracks and other channels
  /** Tries a name before the dialog closes. */
  const tried = (f: (name: string) => readonly Change[]) => (name: string) => { try { f(name); return null; } catch (e) { return e instanceof Refused ? t(`refused.${e.reason}`, { detail: e.detail }) : String(e); } };
  async function askRename(kind: "channel" | "section", name: string) {
    const next = await askName(t("ask.rename", { name }), name, (n) => (n === name ? null : tried((x) => rename(desk.file, kind, name, x))(n)));
    if (next) await renameTo(kind, name, next);
  }
  async function renameTo(kind: "channel" | "section", name: string, next: string) {
    if (next === name || !await desk.edit((_, file) => rename(file, kind, name, next), said("renamed", { name, next }))) return;
    if (kind === "channel") { if (files.device.chordTracks[files.open.song?.id ?? ""] === name) desk.hearChordsWith(next); desk.channel = next; if (files.open.song) void users.rename(files.open.song.id, name, next); } else desk.section = next;
  }
  /** Gives a channel another sound. Asks first when curves go with the old one. True when it did. */
  async function changeSound(operation: Operation, name: string, sound: string, shared = false): Promise<boolean> {
    for (let agreed = ""; ;) {
      let open: readonly Gone[] | undefined;
      const done = await desk.edit(operation, (n) => said(n ? "soundSetWithout" : "soundSet", { name, sound, n }), undefined, { mend: (s, f, wrong) => removeUnfit(s, f, name, wrong, shared), agree(gone) { if (JSON.stringify(gone) === agreed) return true; open = gone; return false; } });
      if (!open) return done;
      const list = (["automation", "modulation", "output"] as const).flatMap((kind) => { const all = open!.filter((g) => g.kind === kind).map((g) => g.target); return all.length ? [t(`ask.${kind}`, { list: [...new Set(all)].join(", ") })] : []; });
      if (!await desk.ask({ title: t("ask.changeSound", { name, sound }), text: `${t("ask.changeSoundText", { n: open.length })}\n${list.join("\n")}`, ok: t("ask.changeSoundOk"), red: true, fields: [] })) return false;
      // The song may have changed while the question was open. Then it asks again.
      agreed = JSON.stringify(open);
    }
  }
  /** The track comes right after `after`, or at the end. `value` is a sound of the list. `@…` is a preset of the user, and `+…` an installed plugin. */
  async function newTrack(value = "SoraotoSynth.concert_grand", after?: string) {
    const own = mySounds().filter((m) => m.kind === "instrument"), chosen = async (v: string) => (/^[@+]/.test(v) ? soundFrom(v) : { kind: "instrument" as const, text: () => v }), silent = "-", whole = "=", none = (v: string) => v === silent || v === whole, make = (d: Placed | null, linear = false) => (n: string) => (d ? withSound(d, (s, f, text) => addTrack(s, f, n, text, false, after)) : (_: string, f: Song) => addTrack(_, f, n, undefined, linear, after));
    const got = await desk.ask({ title: t("track.add"), ok: t("ask.add"), fields: [{ name: "name", label: t("ask.name"), value: freshOr("Track") }, { name: "sound", label: t("track.sound"), value, groups: [{ label: t("audio.title"), options: [{ value: silent, label: t("linear.inSections") }, { value: whole, label: t("linear.inSong") }] }, ...(own.length ? [{ label: t("plugins.mine"), options: own.map((m) => ({ value: m.value, label: m.label })) }] : []), ...STARTERS.map((g) => ({ label: t(`sounds.${g.key}`), options: g.names.map((n) => ({ value: n, label: soundLabel(n) })) }))] }],
      check: async ({ name, sound }) => { try { const d = none(sound) ? null : await chosen(sound); return tried((n) => make(d)(n)(desk.source, desk.file))(name.trim()); } catch (e) { return e instanceof Error ? e.message : String(e); } } });
    if (!got) return;
    const d = none(got.sound) ? null : await chosen(got.sound);
    if (await desk.edit(make(d, got.sound === whole)(got.name.trim()), said("trackAdded", { name: got.name }))) desk.show({ channel: got.name.trim(), tab: "notes" });
  }
  /** `Track`, or `Track2` when it is taken. */
  const freshOr = (name: string, kind: NameKind = "channel") => ((kind === "section" ? desk.sections : desk.channels.map((c) => c.name)).includes(name) ? freshName(desk.file, name, kind) : name);
  /** Lets one choose what a new bus does first. */
  function busMenu(at: HTMLElement, made?: (name: string) => void) {
    desk.openMenu(at, ([["room", "Room", "Reverb.room { mix: 1.0 }"], ["plate", "Plate", "Reverb.plate { mix: 1.0 }"], ["hall", "Hall", "Reverb.hall { mix: 1.0 }"], ["echo", "Echo", "StereoDelay { time: 1/8d mix: 1.0 }"], ["empty", "Bus", undefined]] as const).map(([key, base, effect]): Entry => ({ label: t(`buses.${key}`), async run() { const name = await newBus(effect, base); if (name) made?.(name); } })));
  }
  async function newBus(effect?: string | Placed, base = "Room") {
    const d: Placed = typeof effect === "object" ? effect : { kind: "effect", text: () => effect ?? "" }, add = (n: string) => withSound(d, (s, f, text) => addBus(s, f, n, text || undefined));
    const name = await askName(t("route.addBus"), freshOr(base), tried((n) => add(n)(desk.source, desk.file)));
    if (name && await desk.edit(add(name), said("busAdded", { name }))) { desk.show({ channel: name, tab: "sound" }); return name; }
  }
  /** Whether a track has its audio in the sections, so that it can become a linear one. */
  const canLinear = (name: string) => desk.quiet.has(name) && !desk.linear.has(name) && desk.sections.some((s) => partIn(sectionOf(desk.file, s), name));
  /** The audio of a track goes to places of the song, and sounds the same. */
  async function toLinear(name: string) {
    for (let agreed = ""; ;) {
      let ask = "", flat = false;
      const done = await desk.edit((source, file, { song }) => {
        const got = linearized({ source, file, song }, name), now = `${got.takes}/${got.clips}`;
        if ((got.takes || got.clips) && now !== agreed) { ask = now; return []; }
        flat = got.flat;
        return got.changes;
      }, said("madeLinear", { name }), undefined, { check: (was, now) => { if (!flat && !sameSound(was, now, name)) refuse("cannot"); } });
      if (!ask) return done;
      const [takes, clips] = ask.split("/").map(Number);
      if (!await desk.ask({ title: t("linear.convertAsk", { name }), text: [takes ? t("linear.lostTakes", { n: takes }) : "", clips ? t("linear.lostClips", { n: clips }) : ""].filter(Boolean).join("\n"), ok: t("linear.convertDo"), red: true, fields: [] })) return false;
      // The song may have changed while the question was open. Then it asks again.
      agreed = ask;
    }
  }
  function channelMenu(name: string, at: MouseEvent | HTMLElement) {
    const kind = desk.channels.find((c) => c.name === name)?.kind, i = desk.tracks.indexOf(name);
    desk.channel = name;
    const move = (by: 1 | -1): Entry => ({ label: t(by < 0 ? "menu.left" : "menu.right"), off: by < 0 ? !i : i === desk.tracks.length - 1, run: () => void desk.edit((s, f) => moveBy(s, f, "track", name, by)) });
    desk.openMenu(at, [
      ...(["sound", "route", "track"] as const).map((tab): Entry => ({ label: t(`tabs.${tab}`), run: () => desk.show({ tab }) })), { label: t("sound.addEffect"), run: () => { desk.show({ tab: "sound" }); desk.browse("effect"); } },
      ...(kind === "master" ? [] : [null, { label: t("menu.rename"), run: () => void askRename("channel", name) },
        ...(kind === "track" ? [{ label: t("track.addAfter"), run: () => void newTrack(undefined, name) }, { label: t("menu.duplicate"), async run() { const next = freshName(desk.file, name, "channel"); if (await desk.edit((s, f) => copyTrack(s, f, name, next), said("copied", { name, next }))) desk.channel = next; } }, move(-1), move(1), ...(canLinear(name) ? [{ label: t("linear.convert"), run: () => void toLinear(name) }] : [])] : []), null,
        { label: t("menu.remove", { name }), red: true, run: () => void desk.edit((s, f) => removeChannel(s, f, name), said("removed", { name })) }]),
    ]);
  }

  // Sections and their order
  async function newSection() {
    const got = await desk.ask({ title: t("section.add"), ok: t("ask.add"), fields: [{ name: "name", label: t("ask.name"), value: freshOr("Section", "section") }, { name: "bars", label: t("section.bars"), value: "8", kind: "number", min: 1, max: 128 }], check: ({ name, bars }) => tried((n) => addSection(desk.source, desk.file, n, Math.round(Number(bars)) || 0))(name.trim()) });
    if (got && await desk.edit((source, file) => addSection(source, file, got.name.trim(), Math.round(Number(got.bars))), said("sectionAdded", { name: got.name }))) desk.show({ section: got.name.trim(), tab: "chords" });
  }
  function order(change: (list: Step[]) => Step[], message?: ReturnType<typeof said>) {
    let origins: (number | undefined)[] | undefined;
    return desk.edit((source, file) => { const next = change(steps(source, file)); origins = next.map((s) => s.from); return setSteps(source, file, next); }, message, undefined, { origins: () => origins });
  }
  function sectionMenu(name: string, at: MouseEvent | HTMLElement) {
    const i = desk.sections.indexOf(name), played = desk.plays.has(name);
    const move = (by: 1 | -1): Entry => ({ label: t(by < 0 ? "menu.up" : "menu.down"), off: by < 0 ? !i : i === desk.sections.length - 1, run: () => void desk.edit((s, f) => moveBy(s, f, "section", name, by)) });
    desk.openMenu(at, [
      { label: t("tabs.section"), run: () => desk.show({ section: name, tab: "section" }) }, { label: t(repeats(name) ? "section.stop" : "section.repeat"), off: !played, run: () => void playSection(name) }, null,
      { label: t("menu.rename"), run: () => void askRename("section", name) },
      { label: t("menu.duplicate"), async run() { const next = freshName(desk.file, name, "section"); if (await desk.edit((s, f) => copySection(s, f, name, next), said("copied", { name, next }))) desk.show({ section: next }); } },
      { label: t("section.append"), run: () => void order((l) => [...l, { name }], said("appended", { name })) }, move(-1), move(1), null,
      { label: t("menu.remove", { name }), red: true, off: desk.sections.length < 2, run: () => void desk.edit((s, f) => removeSection(s, f, name), said("removed", { name })) },
    ]);
  }
  /** Whether a section plays by itself, over and over. */
  const repeats = (name: string) => { const { mode, loop } = session.state; return mode === "playing" && loop?.section !== undefined && !!desk.plays.get(name)?.includes(loop.section); };
  /** Plays a section over and over. The button of the one that plays stops it. */
  async function playSection(name: string) {
    if (repeats(name)) { await session.stop(); await session.setLoop(null); return; }
    const p = desk.played(name);
    if (!p) return;
    const playing = session.state.mode === "playing", setting = session.setLoop({ from: p.from, to: p.to, section: p.index });
    desk.show({ section: name });
    // The sound has to begin within the click.
    if (!playing) await session.play(p.from);
    await setting;
  }

  // Clips
  const has = (key: string) => { const [s, tr] = clipAt(key); return desk.sections.includes(s) && clipText(desk.source, desk.file, s, tr) !== undefined; };
  /** The place in the table that the keyboard is at. */
  const focused = () => { const at = document.activeElement?.closest<HTMLElement>("[data-clip]")?.dataset.clip; return at !== undefined && desk.sections.includes(clipAt(at)[0]) ? at : undefined; };
  /** The chosen clips, or the one at the keyboard, or the open one. */
  const chosen = () => { const many = [...desk.clips].filter(has), at = focused(); return many.length ? many : [at ?? cell(desk.section, desk.tab === "chords" ? null : desk.channel)].filter(has); };
  const lanesIn = (text: string) => /^\s*\{(?:\s|\/\/[^\n]*|@\S+)*[A-Z_]\w*\s*:/.test(text);
  function copyClips(keys = chosen()) {
    if (!keys.length) { session.say("error", "said.noClip"); return false; }
    const at = keys.map(clipAt), rows = at.map(([s]) => desk.sections.indexOf(s)), columns = at.map(([, tr]) => (tr === null ? 0 : desk.tracks.indexOf(tr)));
    copied = { clips: at.map(([s, tr], i) => { const text = clipText(desk.source, desk.file, s, tr)!; return { row: rows[i] - Math.min(...rows), column: columns[i] - Math.min(...columns), text, chords: tr === null, lanes: lanesIn(text) }; }) };
    session.say("ok", "said.clipsCopied", { n: keys.length });
    return true;
  }
  const dropEdits = (keys: readonly string[]) => keys.map((k) => (s: string, f: Song) => { const [section, tr] = clipAt(k); return setClip(s, f, section, tr, null); });
  async function dropClips(keys = chosen()) { if (keys.length && await desk.edit((source) => inTurn(source, dropEdits(keys)), said("clipsRemoved", { n: keys.length }))) desk.clips = new Set(); }
  async function land(clips: readonly Copied[], row: number, column: number, drops: readonly string[], message: ReturnType<typeof said>) {
    const puts: { key: string; text: string }[] = [];
    for (const c of clips) {
      const section = desk.sections[row + c.row], track = c.chords ? null : desk.tracks[column + c.column];
      if (!section || track === undefined) { session.say("error", "said.clipOutside"); return; }
      if (track !== null && (desk.laned.get(track) ?? c.lanes) !== c.lanes) { session.say("error", "said.clipKind", { track }); return; }
      puts.push({ key: cell(section, track), text: c.text });
    }
    if (await desk.edit((source) => inTurn(source, [...dropEdits(drops), ...puts.map(({ key, text }) => (s: string, f: Song) => { const [section, tr] = clipAt(key); return setClip(s, f, section, tr, text); })]), message)) desk.clips = new Set(puts.length > 1 ? puts.map((p) => p.key) : []);
  }
  async function pasteClips(section?: string, track?: string | null) {
    if (section === undefined || track === undefined) [section, track] = clipAt(focused() ?? cell(desk.section, desk.tab === "chords" ? null : desk.channel));
    if (!copied) { session.say("error", "said.noClip"); return; }
    await land(copied.clips, desk.sections.indexOf(section), track === null ? 0 : desk.tracks.indexOf(track), [], said("clipsPasted", { n: copied.clips.length }));
  }
  /** Carries clips to another place of the table. */
  async function carryClips(keys: readonly string[], from: string, to: string, copy: boolean) {
    const [s0, t0] = clipAt(from), [s1, t1] = clipAt(to);
    if (t0 === null || t1 === null) return;
    const row = desk.sections.indexOf(s1) - desk.sections.indexOf(s0), column = desk.tracks.indexOf(t1) - desk.tracks.indexOf(t0);
    await land(keys.map((k) => { const [s, tr] = clipAt(k), text = clipText(desk.source, desk.file, s, tr)!; return { row: desk.sections.indexOf(s), column: desk.tracks.indexOf(tr!), text, chords: false, lanes: lanesIn(text) }; }), row, column, copy ? [] : keys, said(copy ? "clipsPasted" : "clipsMoved", { n: keys.length }));
  }
  async function newClip(section: string, track: string, lanes = desk.laned.get(track), at?: MouseEvent | HTMLElement) {
    desk.show({ section, channel: track, tab: "notes" });
    if (desk.quiet.has(track)) return;
    if (at && (lanes === undefined || (!lanes && canAccompany(section, track)))) { desk.openMenu(at, [{ label: t("clip.asNotes"), icon: "notes", run: () => void newClip(section, track, false) }, accompanyEntry(section, track), ...(lanes === undefined ? [{ label: t("clip.asDrums"), icon: "sections" as const, run: () => void newClip(section, track, true) }] : []), { label: t("audio.add"), icon: "audio", run: () => audio.choose({ section, track }) }]); return; }
    await desk.edit((source, file) => setClip(source, file, section, track, emptyClip(desk.barsOf(section), lanes ?? false)));
  }
  const canAccompany = (section: string, track: string) => desk.harmonized.has(section) && desk.noted.includes(track);
  const accompanyEntry = (section: string, track: string): Entry => ({ label: t("clip.accompany"), icon: "chords", off: !canAccompany(section, track), ...(!desk.harmonized.has(section) && { note: t("clip.noChords") }), run: () => { desk.accompany = { section, track }; } });
  function clipMenu(section: string, track: string | null, at: MouseEvent) {
    const key = cell(section, track), many = desk.clips.has(key) && desk.clips.size > 1 ? [...desk.clips].filter(has) : null, there = has(key);
    if (!many) { desk.clips = new Set(); desk.show({ section, ...(track !== null && { channel: track }), tab: track === null ? "chords" : "notes" }, false); }
    const keys = many ?? [key];
    desk.openMenu(at, [
      { label: t("menu.copy"), keys: "Mod+C", off: !there, run: () => void copyClips(keys) }, { label: t("menu.cut"), keys: "Mod+X", off: !there, run: () => { if (copyClips(keys)) void dropClips(keys); } }, { label: t("menu.paste"), keys: "Mod+V", off: !copied, run: () => void pasteClips(section, track) }, null,
      ...(track !== null && !many ? [{ label: t("tabs.clip"), off: !there, run: () => desk.show({ tab: "clip" as const }) }] : []),
      ...(track !== null && !many && !desk.laned.get(track) && !desk.quiet.has(track) ? [{ ...accompanyEntry(section, track), icon: undefined }] : []),
      ...(track !== null && !many ? [{ label: t("audio.add"), run: () => audio.choose({ section, track }) }] : []),
      { label: t("clip.remove"), keys: "Delete", red: true, off: !there, run: () => void dropClips(keys) },
    ]);
  }
  const addMasterStrip = () => desk.edit((s, f) => addMaster(s, f));
  return { canLinear, toLinear, changeSound, newSong, pickFile, takeFiles, saveBlob, saveSong, songMenu, fileMenu, nameVersion, openSong, openSample, newModule, openModule, moduleMenu, askRename, renameTo, askName, tried, newTrack, newBus, busMenu, channelMenu, newSection, order, sectionMenu, playSection, repeats, copyClips, dropClips, pasteClips, carryClips, newClip, canAccompany, clipMenu, soundWord, addMasterStrip };
}
