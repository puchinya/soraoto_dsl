// The files and the session with the real browser and engine.
import type { Catalog } from "../../../engine/compiler/index.ts";
import { descriptorOf } from "../../../engine/host/engine.ts";
import { memoryDatabase, openDatabase } from "./database.ts";
import { type Channel, Library } from "./library.ts";
import { MidiKeys } from "./midi.ts";
import { fetchModule, urlOf } from "./modules.ts";
import { encodeOpus } from "./opus.ts";
import * as player from "./player.ts";
import { Session } from "./session.ts";
import { type Compiler, songCompiler } from "./song.ts";
import { Studio } from "./studio.ts";
import { CLIENT, KEYS } from "./sync/client.ts";
import { Drive } from "./sync/drive.ts";
import { Key } from "./sync/key.ts";
import { Sync } from "./sync/sync.ts";
import { encodeWav } from "./wav.ts";

let built: Promise<Catalog> | undefined, compiler: Promise<Compiler> | undefined;
/** The sounds and effects of the player. */
export const catalog = () => {
  built ??= fetch(urlOf("wasm/catalog.json")).then((response) => { if (!response.ok) throw new Error(`catalog.json: HTTP ${response.status}`); return response.json() as Promise<Catalog>; });
  built.catch(() => { built = undefined; });
  return built;
};
export function prepare() {
  compiler ??= catalog().then((catalog) => {
    return songCompiler({ catalog, describe: async (uri) => descriptorOf(await fetchModule(uri)) });
  });
  // A failed download may succeed the next time.
  compiler.catch(() => { compiler = undefined; });
  return compiler;
}

export const library = await (async () => {
  try { return new Library(await openDatabase(indexedDB), { channel: new BroadcastChannel("soraoto") as unknown as Channel }); }
  // A browser may forbid it, as in some private windows.
  catch (e) { console.error(e); return new Library(memoryDatabase(), { safe: false }); }
})();

export const session: Session = new Session({
  compile: async (source, read) => (await prepare())(source, read),
  module: (name) => studio.textOfModule(name),
  player, encodeWav, encodeOpus,
  // The engine computes far ahead by itself, so the output needs no deep buffer.
  createContext: (latencyHint) => new AudioContext({ latencyHint }),
  save(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type })), link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  painted: () => new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve, 0)); }),
  frame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
});

export const studio: Studio = new Studio(session, library, {
  async read(file) {
    const response = await fetch(new URL(`songs/${file}`, document.baseURI), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  },
});

export const midi = new MidiKeys();

const key = new Key(new BroadcastChannel(KEYS) as unknown as Channel);
export const sync = new Sync(library, new Drive(() => key.token), {
  flush: () => studio.flush(),
  renamed: (from, to) => studio.moduleRenamed(from, to),
  both: (title) => session.say("error", "status.bothKept", { title }),
  alone: async (work) => { let mine = false; await navigator.locks.request("soraoto-sync", { ifAvailable: true }, async (lock) => { if (lock) { mine = true; await work(); } }); return mine; },
  online: () => navigator.onLine,
  log: (event, values) => session.log.add(event, values),
});
key.changed = (what) => {
  if (what === "came" && !sync.on) void library.setDevice({ sync: true }).then(() => { sync.key = true; });
  else if (what === "left") void library.setDevice({ sync: false }).then(() => { sync.key = false; });
  else sync.key = !!key.token;
};
// Google may end a key early.
sync.listen((s) => { if (s.trouble === "key" && key.token) key.end(); });
/** Only a click may call this, or the browser opens no window. */
export const connect = () => { if (CLIENT && !window.open("signin.html", "soraoto-signin", "popup,width=520,height=640")) session.say("error", "sync.popup"); };
export async function disconnect() { key.leave(); await library.setDevice({ sync: false }); sync.key = false; }
export const startSync = () => { if (library.shelf.device.sync) key.ask(); void sync.look(); };
for (const event of ["online", "offline"]) window.addEventListener(event, () => { void sync.look(); void sync.run(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void sync.run(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void studio.flush(); });
window.addEventListener("pagehide", () => { void studio.flush(); session.close(); });
// The page may come back from the cache of the browser. Then the next Play makes another output.
