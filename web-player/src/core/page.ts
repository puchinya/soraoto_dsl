// The session with the real browser and engine.
import type { Catalog } from "../../../engine/compiler/index.ts";
import { descriptorOf } from "../../../engine/host/engine.ts";
import { fetchModule, urlOf } from "./modules.ts";
import { encodeOpus } from "./opus.ts";
import * as player from "./player.ts";
import { Session } from "./session.ts";
import { type Compiler, songCompiler } from "./song.ts";
import { encodeWav } from "./wav.ts";

let compiler: Promise<Compiler> | undefined;
function prepare() {
  compiler ??= fetch(urlOf("wasm/catalog.json")).then(async (response) => {
    if (!response.ok) throw new Error(`catalog.json: HTTP ${response.status}`);
    return songCompiler({ catalog: await response.json() as Catalog, describe: async (uri) => descriptorOf(await fetchModule(uri)) });
  });
  // A failed download may succeed the next time.
  compiler.catch(() => { compiler = undefined; });
  return compiler;
}

export const session = new Session({
  compile: async (source) => (await prepare())(source),
  player, encodeWav, encodeOpus,
  // The engine computes far ahead by itself, so the output needs no deep buffer.
  createContext: () => new AudioContext({ latencyHint: "balanced" }),
  async read(file) {
    const response = await fetch(new URL(`songs/${file}`, document.baseURI), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  },
  save(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type })), link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  storage: localStorage,
  painted: () => new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve, 0)); }),
  frame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
});
window.addEventListener("pagehide", () => session.close());
