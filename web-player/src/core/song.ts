// Compiles a song and its plan for the player.
import { catalogEntry } from "../../../engine/compiler/catalog.ts";
import type { FindAudio } from "../../../engine/compiler/audio.ts";
import { compile } from "../../../engine/compiler/index.ts";
import type { Catalog, CatalogEntry, Diagnostic, Song } from "../../../engine/compiler/index.ts";
import { type Built, buildPlan } from "../../../engine/compiler/plan.ts";
import type { Descriptor } from "../../../engine/host/engine.ts";
import { installedId } from "./plugin/plugins.ts";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Where the song lies in the project. Shared modules lie beside it, so that `import "riffs.soraoto"` finds them. */
const FOLDER = "songs/";
export const SONG = `${FOLDER}song.soraoto`;
/** The shared module of a file name in a diagnostic, or undefined for the song. */
export const moduleOf = (file: string) => (file === SONG ? undefined : file.slice(FOLDER.length));

/** `plugins` has what the song imports, by its place. */
export interface Made extends Omit<Built, "problems"> { song: Song; diagnostics: Diagnostic[]; plugins?: ReadonlyMap<string, CatalogEntry> }
/** `read` has the shared modules by name. */
export type Read = (name: string) => string | undefined;
export type Compiler = (source: string, read?: Read, audio?: FindAudio) => Promise<Made>;

/**
 * `describe(uri)` promises the descriptor of a plugin that a song imports. The result is a function that compiles a text.
 * It gives everything that has no mistake, and all mistakes in `diagnostics`.
 */
export function songCompiler({ catalog, describe }: { catalog: Catalog; describe(uri: string): Promise<Descriptor> }): Compiler {
  /** A plugin that cannot be used has the reason. */
  const plugins = new Map<string, CatalogEntry | string>();
  return async (source, read = () => undefined, audio) => {
    const file = (uri: string) => (uri.startsWith(FOLDER) ? read(uri.slice(FOLDER.length)) : undefined);
    for (const [uri, entry] of plugins) if (typeof entry === "string") plugins.delete(uri);
    for (;;) {
      const missing = new Set<string>(), plugin = (uri: string) => { if (!plugins.has(uri)) missing.add(uri); return plugins.get(uri); };
      const { song, diagnostics } = compile(source, { catalog, uri: SONG, read: file, plugin, audio });
      if (missing.size) {
        await Promise.all([...missing].map(async (uri) => plugins.set(uri, await describe(uri).then((d) => catalogEntry(d, uri), (e) => (installedId(uri) === undefined && !uri.startsWith("server:") ? `There is no plugin ${uri}` : messageOf(e))))));
        continue;
      }
      const known = new Map([...plugins].filter((p): p is [string, CatalogEntry] => typeof p[1] !== "string"));
      const { problems, ...built } = buildPlan(song, [...Object.values(catalog), ...known.values()]);
      return { song, ...built, plugins: known, diagnostics: [...diagnostics, ...problems.map((p) => ({ ...p, ...placeOf(p.file === SONG ? source : file(p.file) ?? "", p.from) }))] };
    }
  };
}

export const errorsOf = ({ diagnostics }: Pick<Made, "diagnostics">) => diagnostics.filter((d) => d.severity === "error");

/** Line and column of a place in a text, both from 1. */
export function placeOf(source: string, at: number) {
  const lines = source.slice(0, at).split("\n");
  return { line: lines.length, column: [...lines.at(-1)!].length + 1 };
}
