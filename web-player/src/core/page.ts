// The files and the session with the real browser and engine.
import type { Catalog } from "../../../engine/compiler/index.ts";
import { sameEachTime } from "../../../engine/host/descriptor.ts";
import { checkedDescriptor, descriptorOf } from "../../../engine/host/engine.ts";
import { agentTools, announce, offer } from "./agent.ts";
import { Questions } from "./evaluate/ask.ts";
import { hands as threads } from "./evaluate/hands.ts";
import { Renders } from "./evaluate/renders.ts";
import { memoryDatabase, openDatabase } from "./database.ts";
import { type Channel, Library } from "./library.ts";
import { coder } from "./material/client.ts";
import { Materials } from "./material/materials.ts";
import { MidiKeys } from "./midi.ts";
import { fetchFile, fetchModule, urlOf } from "./modules.ts";
import * as player from "./player.ts";
import { opus } from "./opus-reader.ts";
import { AgentPlugins, type Offer } from "./plugin/agent.ts";
import { Bodies, type Shelf } from "./plugin/bodies.ts";
import type { Thread } from "./plugin/editor.ts";
import { type OfferedPlugin, parseMarketplace } from "./plugin/offered.ts";
import { type Opened, Plugins, homeOf, importPath, installedId, moduleOf, withoutRenderer } from "./plugin/plugins.ts";
import { SoundServer, type Trouble, servedId } from "./plugin/server.ts";
import { Users } from "./plugin/users.ts";
import { Session, messageOf } from "./session.ts";
import { Awake } from "./wake.ts";
import { Recorder } from "./recording/recording.ts";
import { type Compiler, songCompiler } from "./song.ts";
import { Studio } from "./studio.ts";
import { Alone } from "./alone.ts";
import { CLIENT, KEYS, PICKS } from "./sync/client.ts";
import { Drive } from "./sync/drive.ts";
import { type Held, Key } from "./sync/key.ts";
import { keepPlace, leaveAgain, leaveForKey, pickPage, sameScreen, signInPage, takeAnswer, windowPage } from "./sync/login.ts";
import { Sync } from "./sync/sync.ts";
import type { Wish } from "../pick.ts";
import { writers } from "./writers.ts";

let built: Promise<Catalog> | undefined, compiler: Promise<Compiler> | undefined, offeredList: Promise<readonly OfferedPlugin[]> | undefined;
/** The sounds and effects of the player. */
export const catalog = () => {
  built ??= fetch(urlOf("wasm/catalog.json")).then((response) => { if (!response.ok) throw new Error(`catalog.json: HTTP ${response.status}`); return response.json() as Promise<Catalog>; });
  built.catch(() => { built = undefined; });
  return built;
};
/** Optional plugins offered by this site in `/plugins/marketplace.json` (spec §51.6). */
export const offered = () => {
  offeredList ??= fetch("./plugins/marketplace.json").then((response) => (response.ok ? response.json().then((d) => parseMarketplace(d)?.plugins ?? []) : [])).catch(() => []);
  return offeredList;
};
export function prepare() {
  compiler ??= catalog().then((catalog) => {
    return songCompiler({ catalog, describe: async (uri) => checkedDescriptor((await openPlugin(uri)).module) });
  });
  // A failed download may succeed the next time.
  compiler.catch(() => { compiler = undefined; });
  return compiler;
}

export const library = await (async () => {
  const channel = new BroadcastChannel("soraoto");
  try {
    let made = false;
    const kept = new Library(await openDatabase(indexedDB, () => { made = true; }), { channel: channel as unknown as Channel });
    // A broken database may open and fail only here.
    await kept.open();
    if (lostBefore(made, kept.shelf.songs.length > 0)) kept.lost();
    return kept;
  }
  // A browser may forbid it, as in some private windows. What it has stays as it is, since it may be readable the next time.
  catch (e) { console.error(e); channel.close(); return new Library(memoryDatabase(), { safe: false }); }
})();
/** Whether the browser made the database anew after this app had used one. The mark lies outside of the database, and stays until there are songs again. */
function lostBefore(made: boolean, songs: boolean) {
  const MARK = "soraoto.storage";
  try {
    const mark = localStorage.getItem(MARK), lost = !songs && (made ? mark !== null : mark === "lost");
    localStorage.setItem(MARK, lost ? "lost" : "used");
    return lost;
  } catch { return false; }
}
// Asks the browser not to throw the songs away when it needs room. Firefox asks the user, so not before there is a song.
const unasked = library.listen((shelf, what, _, far) => {
  if (what !== "songs" || far || !shelf.safe) return;
  unasked();
  void navigator.storage?.persist?.().then((kept) => session.log.add("storage.persist", { kept }), () => {});
});

/** The bodies of files, and what the screens of the plugins keep. */
export const users = new Users(library.database), bodies = new Bodies(library.database, {
  room: async () => { const e = await navigator.storage?.estimate?.().catch(() => undefined); return e?.quota === undefined ? Infinity : e.quota - (e.usage ?? 0); },
  channel: new BroadcastChannel("soraoto-files") as unknown as Channel,
});
/** The audio files of the songs. */
export const materials = new Materials(library, bodies, coder(), () => session.moduleChanged());
/** The folder `Plugins`. */
export const plugins = new Plugins(library.database, bodies, { catalog, download: (module, form) => fetchFile(`wasm/plugins/dsp/${module}/plugin.${form}`), offered });
/** The sound server of this computer (spec §71). */
export const server = new SoundServer(library.database, bodies, {
  remote: async () => new Uint8Array(await (await fetchFile("wasm/remote.wasm")).arrayBuffer()),
  changed() { compiler = undefined; session.moduleChanged(); }, back: () => session.renderAgain(), log: (what, values) => session.log.add(what, values),
  async why(): Promise<Trouble> {
    // Safari lets no page of a site speak with this computer. Chrome asks the user.
    if (location.protocol === "https:" && /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)) return "blocked";
    for (const name of ["loopback-network", "local-network-access"]) if ((await navigator.permissions?.query({ name: name as PermissionName }).catch(() => undefined))?.state === "denied") return "permission";
    return "absent";
  },
  unpack: opus.unpack, packets: opus.packets,
  broker: document.querySelector<HTMLMetaElement>('meta[name="link-broker"]')?.content || undefined, device: deviceName(),
  alone: (name, take, lost) => new Promise((done) => {
    navigator.locks.request(`soraoto-computer-${name}`, take ? { steal: true } : { ifAvailable: true }, (lock) => (lock ? new Promise<void>((free) => { done(free); }) : done(null))).catch(lost);
  }),
});
/** What the user sees on the computer. A browser tells no more than this. */
function deviceName() {
  const a = navigator.userAgent, what = /iPhone/.test(a) ? "iPhone" : /iPad/.test(a) || (/Macintosh/.test(a) && navigator.maxTouchPoints > 1) ? "iPad" : /Android/.test(a) ? "Android" : /Windows/.test(a) ? "Windows" : /Macintosh/.test(a) ? "Mac" : /CrOS/.test(a) ? "Chromebook" : "Linux";
  return `${what} · ${/Firefox|FxiOS/.test(a) ? "Firefox" : /Edg/.test(a) ? "Edge" : /Chrom|CriOS/.test(a) ? "Chrome" : "Safari"}`;
}
/** Tries again to make what failed, also what the user had stopped. */
export const renderAgain = () => { server.resume(); session.renderAgain(); };
/** Where the files of a plugin are, by its folder. */
export const shelfOf = (home: string): Shelf => (home.startsWith("server:") ? server.shelf : bodies);
/** A plugin by what the catalog or an import of a song names. */
export async function openPlugin(module: string, exact = false): Promise<Opened> {
  const id = installedId(module), served = servedId(module);
  if (served !== undefined) return server.open(served, exact);
  if (id !== undefined) return plugins.installed(id);
  if (!module.endsWith(".wasm")) return plugins.standard(module);
  const code = await fetchModule(module);
  withoutRenderer(checkedDescriptor(code));
  return { module: code, resources: new Map(), shared: false };
}
player.files.sounds = (audio, rate) => materials.sounds(audio, rate);
player.files.open = openPlugin;
player.files.body = (sha256, home) => shelfOf(home).get(sha256);
player.files.absent = (home, { files, slots }) => shelfOf(home).missing(home, files, slots);
player.files.missing = (plugin, list) => session.say("error", list.some((m) => m.other) ? "status.filesOther" : "status.filesMissing", { plugin, names: list.map((m) => (m.slot ? `${m.slot}/${m.name}` : m.name)).join(", ") });
/** How often a plugin or a file of one came or went. */
let changes = 0;
// Songs may use what was installed, switched off or removed, and a file that came makes a song sound as it says.
bodies.listen((what) => { if (what === "plugins" || what === "bodies") { changes++; compiler = undefined; session.moduleChanged(); } });
/** A thread for the instance behind a screen. */
export const editorThread = (module: string) => { const id = servedId(module); return id !== undefined ? server.thread(id) : new Worker(new URL("./plugin/editor.worker.ts", import.meta.url), { type: "module" }) as unknown as Thread; };
/** Lets go of files and screens that nothing names any more, and of what closed tabs left. */
export const tidy = async () => { await bodies.clean(); await users.clean(new Set(library.shelf.songs.map((s) => s.id))); await cleanRenders(); };

export function saveFile(bytes: Uint8Array<ArrayBuffer> | Blob, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type })), link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export const session: Session = new Session({
  compile: async (source, read) => (await prepare())(source, read, materials.finder(studio.desk.song?.id)),
  module: (name) => studio.textOfModule(name),
  player, writers,
  live: { load: player.live, notes: async (module, voicing, sampleRate, ears) => { const id = servedId(module); return id === undefined ? null : server.live(id, voicing, sampleRate, ears); } },
  // The engine computes far ahead by itself, so the output needs no deep buffer.
  createContext: (latencyHint) => new AudioContext({ latencyHint }),
  save: saveFile,
  painted: () => new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve, 0)); }),
  frame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
});

/** Clips of an audio track by themselves. */
export const alone = new Alone({ beside: (ended) => session.beside(ended), load: player.load, entries: async () => Object.values(await catalog()), failed: (e) => { console.error(e); session.say("error", "status.playFailed", { message: messageOf(e) }); }, log: (event, values) => session.log.add(event, values) });

/** A device that goes to sleep would stop the song. */
const awake = new Awake({
  wakeLock: navigator.wakeLock, visible: () => document.visibilityState === "visible",
  onSight: (changed) => document.addEventListener("visibilitychange", changed),
  refused: (e) => session.log.add("wake.refused", { message: messageOf(e) }),
});
session.listen(({ mode }) => awake.set(mode === "starting" || mode === "playing"));

export const studio: Studio = new Studio(session, library, {
  async read(file) {
    const response = await fetch(new URL(`songs/${file}`, document.baseURI), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  },
});

/** Records the microphone into the open song. What it wrote stays when the tab closes. */
export const recorder = new Recorder({
  database: library.database, session, studio, library, materials,
  room: async () => { const e = await navigator.storage?.estimate?.().catch(() => undefined); return e?.quota === undefined ? Infinity : e.quota - (e.usage ?? 0); },
  lock: (name) => new Promise((done, failed) => {
    if (!navigator.locks) { done(() => {}); return; }
    navigator.locks.request(name, { ifAvailable: true }, (lock) => (lock ? new Promise<void>((free) => { done(free); }) : done(null))).catch(failed);
  }),
  save: (file, name) => saveFile(file, name, file.type),
});
navigator.mediaDevices?.addEventListener?.("devicechange", () => { if (recorder.state.armed) void recorder.look(); });

/** The sound that is rendered for the agent lies in a folder of this tab, which other tabs leave alone while it has the lock. */
const RENDERS = "renders", tab = crypto.randomUUID(), lockOf = (name: string) => `soraoto-renders-${name}`;
let locked: Promise<void> | undefined;
const hands = threads({
  // Held until the page goes away.
  ready: () => (locked ??= new Promise((done) => { void navigator.locks.request(lockOf(tab), () => { done(); return new Promise<void>(() => {}); }); })),
  async remove(folder) {
    const [, own, name] = folder.split("/");
    for (let i = 0; ; i++) {
      try { await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle(RENDERS)).getDirectoryHandle(own)).removeEntry(name, { recursive: true }); return; }
      // A thread that was stopped may still hold a file for a moment.
      catch (e) { if ((e as Error).name === "NotFoundError" || i > 4) return; await new Promise((r) => setTimeout(r, 200)); }
    }
  },
});
async function cleanRenders() {
  const folder = await navigator.storage?.getDirectory?.().then((d) => d.getDirectoryHandle(RENDERS)).catch(() => undefined);
  if (!folder) return;
  const names: string[] = [];
  for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) if (name !== tab) names.push(name);
  for (const name of names) await navigator.locks.request(lockOf(name), { ifAvailable: true }, async (lock) => { if (lock) await folder.removeEntry(name, { recursive: true }).catch(() => {}); });
}
/** Compiles a text as if it were the open song. */
const compile = async (text: string) => (await prepare())(text, (name) => studio.textOfModule(name), materials.finder(studio.desk.song?.id));
/** What the agent rendered of the open song. */
export const renders = new Renders({
  studio, compile, hands, folder: `${RENDERS}/${tab}`, listening: player.listening,
  room: async () => { const e = await navigator.storage.estimate(); return (e.quota ?? 0) - (e.usage ?? 0); },
  // A sound server does not tell when its plugins change.
  world: (made) => (made.sources.some((s) => servedId(s.module) !== undefined) ? null : JSON.stringify([changes, made.audio.map((a) => a.sha256)])),
  async unsteady(made) {
    const modules = [...new Set(made.sources.map((s) => s.module))].filter((m) => !m.startsWith("builtin:")), steady = await Promise.all(modules.map(async (m) => sameEachTime(descriptorOf((await openPlugin(m)).module))));
    return modules.filter((_, i) => !steady[i]);
  },
  async missing(made) {
    return (await Promise.all(made.sources.filter((s) => s.files || s.slots).map(async ({ id, module, files, slots }) => {
      const home = homeOf({ id: descriptorOf((await openPlugin(module)).module).id, module });
      return (await shelfOf(home).missing(home, files, slots)).map((m) => `${id}: ${m.name}`);
    }))).flat();
  },
});
studio.makeRoom = () => renders.free();
/** What the agent asks the user. */
export const asks = new Questions(session);

/** What a song could import: the instruments of the sound server, and what the user installed and did not switch off. */
async function offers(): Promise<Offer[]> {
  await server.ready;
  const { mode, plugins: served } = server.state, installed = (await plugins.all().catch(() => [])).filter((p) => p.origin === "user" && !p.off && !p.gone);
  return [
    ...served.map((p) => ({ plugin: p.plugin, name: p.name, path: importPath(p), module: moduleOf(p), version: p.sha256, descriptor: async () => server.descriptor(p.plugin), ...(mode !== "on" ? { away: "The sound server is not connected. Ask the user to connect it." } : p.state === "broken" && { away: `The sound server cannot run it: ${p.reason ?? "it is broken"}` }) })),
    ...installed.map((p) => ({ plugin: p.plugin, name: p.name, path: importPath(p), module: moduleOf(p), version: p.sha256, descriptor: async () => descriptorOf((await plugins.installed(p.plugin)).module) })),
  ];
}
/** Lets the AI agent of the browser use the app once `ready` settles. Agents are told at once that tools will come. */
export function offerTools(ready: Promise<void>, shown: () => void) {
  // Chrome only tries WebMCP out, and wants a token. One for third parties counts only when a script adds it.
  for (const token of document.querySelector<HTMLMetaElement>('meta[name="origin-trial-tokens"]')?.content.split(/\s+/).filter(Boolean) ?? []) {
    const meta = document.createElement("meta");
    meta.httpEquiv = "origin-trial";
    meta.content = token;
    document.head.append(meta);
  }
  const browser = { document: document as never, window: window as never }, offered = ready.then(() => offer(agentTools({
    studio, shown, plugins: new AgentPlugins({ session, shelf: shelfOf, catalog, offers, open: openPlugin, thread: editorThread }),
    compile, renders, asks, hands, writers,
    async skill(file) {
      const response = await fetch(new URL(`skills/soraoto-dsl/${file}`, document.baseURI));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    },
    async macros() { const [macros, operators] = await Promise.all([import("../../manual/en/standard-macros.md?raw"), import("../../manual/en/lang-streams.md?raw")]); return { macros: macros.default, operators: operators.default }; },
    maySound: () => navigator.userActivation?.hasBeenActive ?? true,
  }), browser));
  announce(offered, browser);
  return offered;
}

export const midi = new MidiKeys();

const key = new Key(new BroadcastChannel(KEYS) as unknown as Channel);
export const drive = new Drive(() => key.token);
export const sync = new Sync(library, bodies, plugins, drive, {
  flush: () => studio.flush(),
  renamed: (from, to) => studio.moduleRenamed(from, to),
  both: (title) => session.say("error", "status.bothKept", { title }),
  alone: async (work) => { let mine = false; await navigator.locks.request("soraoto-sync", { ifAvailable: true }, async (lock) => { if (lock) { mine = true; await work(); } }); return mine; },
  online: () => navigator.onLine,
  log: (event, values) => session.log.add(event, values),
}, server.computers);
key.changed = (what) => {
  if (what === "left") drive.forget();
  if (what === "came" && !sync.on) void library.setDevice({ sync: true }).then(() => { sync.key = true; });
  else if (what === "left") void library.setDevice({ sync: false, mail: "" }).then(() => { sync.key = false; });
  else sync.key = !!key.token;
};
// Google may end a key early.
sync.listen((s) => { if (s.trouble === "key") endKey(); });
export function endKey() { if (key.token) key.end(); }
/** The account to connect again. Empty where the user has not connected. */
const known = () => { const { sync: on, mail } = library.shelf.device; return on ? mail : ""; };
/** Only a click may call this, or the browser opens no window. */
export function connect(welcome = false) {
  if (!CLIENT) return;
  if (sameScreen()) void signInHere(welcome);
  else if (!window.open(windowPage(known()), "soraoto-signin", "popup,width=520,height=640")) session.say("error", "sync.popup");
}
/** The page itself goes to sign in, and comes back to where the user was. It stays when it cannot keep the song. */
async function signInHere(welcome: boolean) {
  if (!navigator.onLine) { session.say("error", "trouble.offline"); return; }
  await studio.flush();
  const { song, sample, saved } = studio.desk;
  if (saved === "failed") return;
  keepPlace({ song: sample === null ? song?.id ?? null : null, sample, welcome });
  if (!known() || !await leaveAgain(CLIENT, known())) location.assign(signInPage());
}
export const openWindow = (url: string) => void window.open(url, "_blank", "noopener,noreferrer");
export async function disconnect() { key.leave(); drive.forget(); await library.setDevice({ sync: false, mail: "" }); sync.key = false; }
/** The window with the files of Google Drive, and who waits for its answer. */
const picks = new BroadcastChannel(PICKS);
let picking: { id: string; wish(): Wish; done(files: string[]): void } | null = null;
picks.onmessage = ({ data }) => {
  if (!picking || data?.id !== picking.id) return;
  if (data.ready) picks.postMessage({ id: picking.id, wish: picking.wish() });
  else if (Array.isArray(data.files)) { const { done } = picking; picking = null; done(data.files.filter((f: unknown) => typeof f === "string")); }
};
/** Lets the user choose files in Google Drive, and signs in before where that is needed. Only a click may call this. The last question counts. */
export function pickInDrive(wish: () => Wish, done: (files: string[]) => void) {
  const id = crypto.randomUUID();
  picking = { id, wish, done };
  if (!window.open(key.token ? pickPage(id) : windowPage(known(), id), "soraoto-pick", "popup,width=1080,height=700")) { picking = null; session.say("error", "sync.popup"); }
}
let came: Held | null = null;
/** Connects again by itself where the user is connected. True when the page goes away to Google. */
export async function signInAgain() {
  const answer = takeAnswer();
  came = answer?.held ?? null;
  if (CLIENT && answer?.asked) {
    if (came) return false;
    // The page that signs in tells why, and lets the user try again.
    location.replace(signInPage(answer.trouble));
    return true;
  }
  if (!CLIENT || !library.shelf.device.sync) { came = null; return false; }
  if (came) return false;
  key.ask();
  // Another tab answers at once.
  for (let i = 0; i < 10 && !key.token; i++) await new Promise((r) => setTimeout(r, 20));
  return !key.token && await leaveForKey(CLIENT, library.shelf.device.mail);
}
export const startSync = () => { if (came) key.give(came); came = null; void sync.look(); };
for (const event of ["online", "offline"]) window.addEventListener(event, () => { void sync.look(); void sync.run(); server.look(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { void sync.run(); server.look(); } });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { session.hidden(); void studio.flush(); } });
window.addEventListener("pagehide", () => { void studio.flush(); session.close(); });
// The page may come back from the cache of the browser. Then the next Play makes another output.
