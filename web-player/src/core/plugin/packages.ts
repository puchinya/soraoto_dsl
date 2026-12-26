// What a plugin carries beside its sound: its screen, its pictures and its guide.
import type { CatalogEntry } from "../../../../engine/compiler/catalog.ts";
import { type Files, filesOf } from "../../../../engine/ui/archive.ts";
import { profileOf } from "../../../../engine/ui/profile.ts";
import { type Screen, readScreen } from "../../../../engine/ui/screen.ts";
import type { Opened } from "./plugins.ts";

export interface Package { /** What is in the archive of the module. */ files: Files; /** What the plugin itself reads, by the path in `/resources/`. */ resources: ReadonlyMap<string, Uint8Array<ArrayBuffer> | Blob>; screen?: Screen; /** Why there is no screen although the plugin has one. */ problem?: string; guide?: string }
const packages = new WeakMap<CatalogEntry, Promise<Package>>(), text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
export const SCREEN = "ui/main.soraotoui", GUIDE = "docs/guide.md";

/** `open` gets a plugin that is not bundled, or whose screen has pictures. */
export function packageOf(entry: CatalogEntry, open: () => Promise<Pick<Opened, "module"> & Partial<Opened>>): Promise<Package> {
  let made = packages.get(entry);
  if (!made) {
    packages.set(entry, (made = read(entry, open)));
    // The entry of a bundled plugin lives as long as the page. What could not be fetched may come the next time.
    if (entry.pictures) void made.then((p) => { if (p.problem) packages.delete(entry); });
  }
  return made;
}
/** The texts of a bundled plugin, which are there before the plugin is. */
export const textsOf = (entry: CatalogEntry): Files => new Map(Object.entries(entry.texts ?? {}).map(([path, t]) => [path, new TextEncoder().encode(t)]));
async function read(entry: CatalogEntry, open: Parameters<typeof packageOf>[1]): Promise<Package> {
  let files: Files = new Map(), resources: Package["resources"] = new Map();
  try {
    if (entry.texts && !entry.pictures) files = textsOf(entry);
    else if (!entry.module.startsWith("builtin:")) { const opened = await open(); files = await filesOf(opened.module); resources = new Map<string, Uint8Array<ArrayBuffer> | Blob>([...resourcesOf(files), ...(opened.resources ?? [])]); }
    const guide = files.get(GUIDE), source = files.get(SCREEN), about = guide && guide.length <= 65_536 ? { guide: text(guide) } : {};
    if (!source) return { files, resources, ...about };
    const { screen, diagnostics: [first] } = readScreen(text(source), profileOf(entry, files), SCREEN);
    return { files, resources, ...about, ...(screen ? { screen } : { problem: first ? `${SCREEN}:${first.line}:${first.column}: ${first.message}` : SCREEN }) };
  } catch (e) { return { files, resources, problem: e instanceof Error ? e.message : String(e) }; }
}
/** The files that a plugin reads itself, by their path in `/resources/`. */
export const resourcesOf = (files: Files) => new Map([...files].flatMap(([path, bytes]) => (path.startsWith("resources/") ? [[path.slice(10), bytes] as const] : [])));
