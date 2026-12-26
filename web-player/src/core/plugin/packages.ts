// What a plugin carries beside its sound: its screen, its pictures and its guide.
import type { CatalogEntry } from "../../../../engine/compiler/catalog.ts";
import type { Descriptor } from "../../../../engine/host/types.ts";
import { type Files, filesOf } from "../../../../engine/ui/archive.ts";
import { profileOf } from "../../../../engine/ui/profile.ts";
import { type Screen, readScreen } from "../../../../engine/ui/screen.ts";

export interface Package { files: Files; screen?: Screen; /** Why there is no screen although the plugin has one. */ problem?: string; guide?: string }
const packages = new WeakMap<CatalogEntry, Promise<Package>>(), text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
export const SCREEN = "ui/main.soraotoui", GUIDE = "docs/guide.md";

/** `module` gets the code of a plugin that is not bundled. */
export function packageOf(entry: CatalogEntry, module: () => Promise<WebAssembly.Module>): Promise<Package> {
  let made = packages.get(entry);
  if (!made) packages.set(entry, (made = read(entry, module)));
  return made;
}
async function read(entry: CatalogEntry, module: () => Promise<WebAssembly.Module>): Promise<Package> {
  let files: Files = new Map();
  try {
    files = entry.texts ? new Map(Object.entries(entry.texts).map(([path, t]) => [path, new TextEncoder().encode(t)])) : entry.module.startsWith("builtin:") ? files : await filesOf(await module());
    const guide = files.get(GUIDE), source = files.get(SCREEN), about = guide && guide.length <= 65_536 ? { guide: text(guide) } : {};
    if (!source) return { files, ...about };
    const { screen, diagnostics: [first] } = readScreen(text(source), profileOf(entry, files), SCREEN);
    return { files, ...about, ...(screen ? { screen } : { problem: first ? `${SCREEN}:${first.line}:${first.column}: ${first.message}` : SCREEN }) };
  } catch (e) { return { files, problem: e instanceof Error ? e.message : String(e) }; }
}
/** The files that a plugin reads itself, by their path in `/resources/`. */
export const resourcesOf = (files: Files) => new Map([...files].flatMap(([path, bytes]) => (path.startsWith("resources/") ? [[path.slice(10), bytes] as const] : [])));
export type { Descriptor };
