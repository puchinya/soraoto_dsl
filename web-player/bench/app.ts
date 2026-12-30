// The tools that the page gives to an AI, without a browser. `folder` is a checkout of web-player, so that an older version can be tried with the same tasks.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** They need somebody at the screen, or give a sound. */
const LEFT_OUT = new Set(["ask_user", "play_song", "stop_song"]);
export interface Tool { name: string; description: string; input: object; run(input: Record<string, unknown>): Promise<any> }
export interface App { tools: Tool[]; text(): string; open(text: string): Promise<void>; idle(): Promise<void> }

export async function appOf(folder: string, before: string = ""): Promise<App> {
  // Older versions have other types, so nothing here is checked against them.
  const from = (file: string): Promise<any> => import(pathToFileURL(path.join(folder, file)).href), read = (file: string) => readFileSync(path.join(folder, file), "utf8");
  const [{ catalog, compileSong }, { agentTools }, { memoryDatabase }, { Library }, { Session }, { Studio }, { AgentPlugins }, { Bodies }, { rendersFor, macros }] = await Promise.all(["scripts/songs.ts", "src/core/agent.ts", "src/core/database.ts", "src/core/library.ts", "src/core/session.ts", "src/core/studio.ts", "src/core/plugin/agent.ts", "src/core/plugin/bodies.ts", "tests/renders.ts"].map(from));
  let studio: any;
  const session = new Session({ compile: compileSong, module: (name: string) => studio.textOfModule(name), painted: async () => {}, frame: () => 0, cancelFrame() {} }), database = memoryDatabase(), bodies = new Bodies(database);
  studio = new Studio(session, new Library(database), { read: async (file: string) => read(`public/songs/${file}`) });
  await studio.start(); await studio.loadSamples();
  const { renders, asks, hands, writers } = rendersFor({ studio, compile: compileSong });
  const plugins = new AgentPlugins({ session, shelf: () => bodies, catalog: async () => catalog, offers: async () => [], open: async (module: string) => { throw new Error(`${module} has no screen here`); }, thread() { throw new Error("No thread here"); } });
  const all: Tool[] = agentTools({ studio, renders, asks, hands, writers, plugins, macros, compile: compileSong, skill: async (file: string) => read(`public/skills/soraoto-dsl/${file}`), maySound: () => false, shown() {} });
  const app: App = {
    tools: all.filter((t) => !LEFT_OUT.has(t.name)), text: () => session.document?.text ?? "",
    async open(text) { await studio.addSong(text); },
    async idle() { const job = renders.jobs?.now; if (job) await renders.jobs.wait(job, 600_000); },
  };
  if (before) await app.open(before);
  return app;
}
/** A checkout with its packages and the built engine, or why it cannot be used. */
export function usable(folder: string) {
  if (!existsSync(path.join(folder, "node_modules"))) return `${folder} has no packages. Run npm ci there.`;
  const engine = path.join(folder, "../build/engine/engine-wasm.wasm");
  return existsSync(engine) && statSync(engine).size ? undefined : `${engine} is not there. Run node engine/build.ts in that checkout.`;
}
