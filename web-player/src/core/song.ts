// Compiles a song and its plan for the player.
import { catalogEntry } from "../../../engine/compiler/catalog.ts";
import { compile } from "../../../engine/compiler/index.ts";
import type { Catalog, CatalogEntry, Diagnostic, Song } from "../../../engine/compiler/index.ts";
import { type Built, buildPlan } from "../../../engine/compiler/plan.ts";
import type { Descriptor } from "../../../engine/host/engine.ts";

/** Where the song lies in the project. Shared modules lie beside it, so that `import "riffs.soraoto"` finds them. */
const FOLDER = "songs/";
export const SONG = `${FOLDER}song.soraoto`;
/** The shared module of a file name in a diagnostic, or undefined for the song. */
export const moduleOf = (file: string) => (file === SONG ? undefined : file.slice(FOLDER.length));

/** `plugins` has what the song imports, by its place. */
export interface Made extends Omit<Built, "problems"> { song: Song; diagnostics: Diagnostic[]; plugins?: ReadonlyMap<string, CatalogEntry | null> }
/** `read` has the shared modules by name. */
export type Read = (name: string) => string | undefined;
export type Compiler = (source: string, read?: Read) => Promise<Made>;

/**
 * `describe(uri)` promises the descriptor of a plugin that a song imports. The result is a function that compiles a text.
 * It gives everything that has no mistake, and all mistakes in `diagnostics`.
 */
export function songCompiler({ catalog, describe }: { catalog: Catalog; describe(uri: string): Promise<Descriptor> }): Compiler {
  const plugins = new Map<string, CatalogEntry | null>();
  return async (source, read = () => undefined) => {
    const file = (uri: string) => (uri.startsWith(FOLDER) ? read(uri.slice(FOLDER.length)) : undefined);
    for (const [uri, entry] of plugins) if (!entry) plugins.delete(uri);
    for (;;) {
      const missing = new Set<string>(), plugin = (uri: string) => { if (!plugins.has(uri)) missing.add(uri); return plugins.get(uri) ?? undefined; };
      const { song, diagnostics } = compile(source, { catalog, uri: SONG, read: file, plugin });
      if (missing.size) {
        await Promise.all([...missing].map(async (uri) => plugins.set(uri, await describe(uri).then((d) => catalogEntry(d, uri), () => null))));
        continue;
      }
      const { problems, ...built } = buildPlan(song, [...Object.values(catalog), ...plugins.values()].filter((entry) => entry !== null));
      return { song, ...built, plugins: new Map(plugins), diagnostics: [...diagnostics, ...problems.map((p) => ({ ...p, ...placeOf(p.file === SONG ? source : file(p.file) ?? "", p.from) }))] };
    }
  };
}

export const errorsOf = ({ diagnostics }: Pick<Made, "diagnostics">) => diagnostics.filter((d) => d.severity === "error");

/** Line and column of a place in a text, both from 1. */
export function placeOf(source: string, at: number) {
  const lines = source.slice(0, at).split("\n");
  return { line: lines.length, column: [...lines.at(-1)!].length + 1 };
}
