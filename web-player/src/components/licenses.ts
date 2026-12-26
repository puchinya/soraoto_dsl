// The licenses that a plugin says it has, for the dialog about it (spec §24.3). Nothing here is markup, whoever wrote it.
import type { CatalogEntry } from "../../../engine/compiler/catalog.ts";
import type { License } from "../../../engine/host/licenses.ts";
import type { Files } from "../../../engine/ui/archive.ts";

export interface LicenseShown { title: string; lines: string[]; url?: string; text: string }
/** `own` is the name of the plugin, whose license is the first one. */
export const licensesOf = (entry: CatalogEntry, files: Files, own: string): LicenseShown[] => (entry.licenses ?? []).map((l: License, i) => ({
  title: [i ? l.name : own, l.version].filter(Boolean).join(" ") + ` (${l.license})`, lines: [l.copyright, l.note].filter((s): s is string => !!s), ...(l.url && /^https:/i.test(l.url) && { url: l.url }),
  text: l.text ?? new TextDecoder().decode(files.get(l.file ?? "")),
}));
