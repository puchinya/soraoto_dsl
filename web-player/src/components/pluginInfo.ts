// What a plugin says about itself, for the one dialog about it. Nobody has checked it.
import { ref } from "vue";
import { type CatalogEntry, catalogEntry } from "../../../engine/compiler/catalog.ts";
import { descriptorOf } from "../../../engine/host/descriptor.ts";
import { library, openPlugin, plugins } from "../core/page.ts";
import { GUIDE, packageOf, textsOf } from "../core/plugin/packages.ts";
import { type PluginRow, installedId } from "../core/plugin/plugins.ts";
import { type Served, servedId } from "../core/plugin/server.ts";
import { i18n } from "../i18n/index.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useServer } from "../stores/server.ts";
import { DEVICES } from "./about.ts";
import { type LicenseShown, licensesOf } from "./licenses.ts";

export interface PluginShown {
  id: string; name: string; about?: string; entry?: CatalogEntry; guide?: string; licenses?: LicenseShown[]; facts: [label: string, value: string][];
  /** What a song has to import. */ row?: PluginRow | Served; /** It comes with the app. */ own?: boolean; /** A song cannot use it now. */ off?: boolean; /** What could not be read. */ problem?: string;
}
export const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : n < 1 << 30 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${(n / (1 << 30)).toFixed(2)} GB`);
/** A phone begins with cards, since a table is too wide for it. */
export const view = ref<"list" | "cards">(globalThis.matchMedia?.("(max-width:600px), (max-height:500px) and (pointer:coarse)").matches ? "cards" : "list");

const t = (key: string, values: Record<string, unknown> = {}) => i18n.global.t(key, values);
async function show(name: string, known: CatalogEntry | undefined, row: PluginRow | Served | undefined, own: boolean, open: () => ReturnType<typeof openPlugin>) {
  const mine = row && row.origin !== "server" ? row : undefined, offer = mine && useLibrary().offered.find((o) => o.id === mine.plugin);
  let entry = known, licenses: LicenseShown[] | undefined, guide: string | undefined, problem: string | undefined;
  try {
    if (own) { const files = textsOf(entry!), text = files.get(GUIDE); licenses = licensesOf(entry!, files, name); guide = text && new TextDecoder().decode(text); }
    else {
      const opened = entry ? undefined : await open();
      entry ??= catalogEntry(descriptorOf(opened!.module), "");
      const found = await packageOf(entry, opened ? async () => opened : open);
      licenses = licensesOf(entry, found.files, entry.about!.name); guide = found.guide;
    }
  } catch (e) { problem = t("licenses.missing", { reason: e instanceof Error ? e.message : String(e) }); }
  const about = entry?.about ?? row, kind = entry?.kind ?? row?.kind, form = mine ? mine.form : own && entry?.file ? entry.file.form ?? "wasm" : undefined, size = mine ? mine.size : entry?.file?.size, sha256 = mine?.sha256 ?? entry?.file?.sha256, facts: PluginShown["facts"] = [];
  const fact = (key: string, value: string | undefined | false) => { if (value) facts.push([t(`info.${key}`), value]); };
  fact("vendor", about?.vendor); fact("kind", kind && t(`plugins.${kind}`)); fact("homepage", entry?.about?.homepage); fact("form", form && size !== undefined && `.${form} · ${sizeText(size)}`);
  fact("source", own ? form && t("folder.standardHint") : row?.origin === "server" && t("server.where")); fact("users", mine?.origin === "user" && t("modules.users", { n: library.usersOf(mine.plugin).length })); fact("sum", sha256);
  return useDesk().ask({
    title: [about?.name ?? name, about?.version].filter(Boolean).join(" "), ok: t("screen.close"), tells: true, page: (own && DEVICES[name]) || offer?.manual, fields: [],
    plugin: { id: entry?.id ?? row!.plugin, name, about: [about && t("folder.vendor", { vendor: about.vendor }), entry?.about?.description].filter(Boolean).join("\n"), entry, guide, licenses, facts, ...(!own && row && { row }), own, off: !!mine?.off, problem },
  });
}
/** About one of the folder. A plugin that is switched off can be looked at, too. */
export function aboutInstalled(p: PluginRow) {
  const [name, entry] = (p.origin === "standard" && Object.entries(useLibrary().catalog).find(([, e]) => e.id === p.plugin)) || [];
  return show(name ?? p.name, entry, p, !!entry, () => plugins.installed(p.plugin, true));
}
/** About one of the sound server. */
export const aboutServed = (p: Served) => show(p.name, undefined, p, false, () => openPlugin(`server:${p.plugin}`));
/** About one that the song uses as `name`. */
export function aboutUsed(name: string, entry: CatalogEntry) {
  const files = useLibrary(), id = installedId(entry.module), far = servedId(entry.module), own = files.catalog[name] === entry;
  return show(name, entry, id !== undefined ? files.plugins.find((p) => p.origin === "user" && p.plugin === id && !p.gone) : far !== undefined ? useServer().state.plugins.find((p) => p.plugin === far) : undefined, own, () => openPlugin(entry.module));
}
