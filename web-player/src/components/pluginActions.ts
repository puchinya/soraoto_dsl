// What the folder `Plugins` can do: take plugins in, keep them up to date, and use what the user added in a song.
import type { File as Song } from "../../../engine/compiler/ast.ts";
import { type CatalogEntry, catalogEntry } from "../../../engine/compiler/catalog.ts";
import { descriptorOf } from "../../../engine/host/descriptor.ts";
import { bodies, library, openPlugin, plugins, session, shelfOf } from "../core/page.ts";
import { PRESETS, type Resource, addToSlot, nameOfPreset, presetPath } from "../core/plugin/bodies.ts";
import { type OfferedPlugin, offeredDescription } from "../core/plugin/offered.ts";
import { type PluginRow, importPath, moduleOf } from "../core/plugin/plugins.ts";
import { packageOf, textsOf } from "../core/plugin/packages.ts";
import type { Served, ServerFile } from "../core/plugin/server.ts";
import { readPreset } from "../core/plugin/presets.ts";
import { inTurn } from "../edit/check.ts";
import { importPlugin } from "../edit/definitions.ts";
import { deviceText } from "../edit/state.ts";
import type { Change } from "../edit/text.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useServer } from "../stores/server.ts";
import { i18n } from "../i18n/index.ts";
import { DEVICES } from "./about.ts";
import { type LicenseShown, licensesOf } from "./licenses.ts";
import { getFile, showTerms } from "./serverActions.ts";

const t = (key: string, values: Record<string, unknown> = {}) => i18n.global.t(key, values), reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : n < 1 << 30 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${(n / (1 << 30)).toFixed(2)} GB`);
const say = (key: `said.plugin${"Added" | "Updated" | "Removed" | "Same"}`, values: Record<string, string | number>) => session.say("ok", key, values), fail = (name: string, e: unknown) => session.say("error", "status.plugin", { plugin: name, detail: reason(e) });
/** Without a choice nothing follows. */
const pick = (accept: string, many: boolean) => new Promise<File[]>((done) => { const input = document.createElement("input"); input.type = "file"; input.multiple = many; input.accept = accept; input.onchange = () => done([...input.files ?? []]); input.click(); });

/** Something to put into a song. An installed plugin has a `row`, and the song may give it another name. */
type Usable = PluginRow | Served;
export interface Placed { kind: CatalogEntry["kind"]; row?: Usable; text(name: string): string }
type Put = (source: string, file: Song, text: string) => readonly Change[];
/** An edit with the import that it needs. */
export const withSound = (d: Placed, put: Put) => (source: string, file: Song): readonly Change[] => {
  if (!d.row) return put(source, file, d.text(""));
  const { changes, name } = importPlugin(source, file, { plugin: d.row.plugin, name: d.row.name, path: importPath(d.row) }, Object.keys(useLibrary().catalog));
  return inTurn(source, [() => changes, (s, f) => put(s, f, d.text(name))]);
};
export interface Mine { value: string; label: string; kind: CatalogEntry["kind"]; plugin: string; row?: Usable; preset?: Resource }
/** The plugin that a folder of the user belongs to. */
function ownerOf(home: string) {
  const files = useLibrary(), at = home.indexOf(":"), [origin, id] = [home.slice(0, at), home.slice(at + 1)];
  if (origin === "standard") { const found = Object.entries(files.catalog).find(([, e]) => e.id === id); return found && { name: found[0], entry: found[1], row: undefined }; }
  const row: Usable | undefined = origin === "server" ? useServer().state.plugins.find((p) => p.plugin === id) : origin === "user" ? files.plugins.find((p) => p.origin === "user" && p.plugin === id && !p.gone) : undefined;
  return row && { name: row.name, entry: undefined, row };
}
/** Installed plugins and the presets of the user. */
export function mySounds(): Mine[] {
  const files = useLibrary(), served = useServer().state;
  return [...served.plugins.map((row): Mine => ({ value: `+server:${row.plugin}`, label: row.name, kind: row.kind, plugin: row.name, row })), ...files.plugins.filter((p) => p.origin === "user" && !p.gone && !p.off).map((row): Mine => ({ value: `+${row.plugin}`, label: row.name, kind: row.kind, plugin: row.name, row })),
    ...[...files.resources, ...served.files].filter((r) => r.path.startsWith(`${PRESETS}/`)).flatMap((r): Mine[] => { const o = ownerOf(r.home); return o && !(o.row && "off" in o.row && o.row.off) ? [{ value: `@${r.id}`, label: nameOfPreset(r), kind: o.entry?.kind ?? o.row!.kind, plugin: o.name, preset: r, ...(o.row && { row: o.row }) }] : []; })];
}
/** The plugin with its parameters. It may have to be opened. */
async function entryOf(home: string): Promise<CatalogEntry | undefined> {
  const o = ownerOf(home);
  return o?.entry ?? (o?.row && catalogEntry(descriptorOf((await openPlugin(moduleOf(o.row))).module), moduleOf(o.row)));
}
export async function soundFrom(value: string): Promise<Placed> {
  const m = mySounds().find((x) => x.value === value);
  if (!m) throw new Error(`there is no ${value.slice(1)}`);
  if (!m.preset) return { kind: m.kind, row: m.row, text: (name) => name };
  const entry = (await entryOf(m.preset.home))!, p = readPreset(entry, await shelfOf(m.preset.home).bytes(m.preset.sha256));
  return { kind: m.kind, ...(m.row && { row: m.row }), text: (name) => deviceText(`${name || m.plugin}${p.preset ? `.${p.preset}` : ""}`, entry, p.values, { state: p.state ?? null, files: p.files ?? null, slots: p.slots ?? null }) };
}

export async function addPlugins(list?: readonly File[]) {
  const desk = useDesk();
  for (const file of list ?? await pick(".wasm,.soraotoplug", true)) {
    try {
      const found = await plugins.check(file), { row, same } = found, now = same && !same.gone ? same : undefined;
      let inherit = true;
      if (now?.sha256 === row.sha256) { say("said.pluginSame", { name: row.name }); continue; }
      // Another vendor may only have taken the ID.
      if (same && same.vendor !== row.vendor) {
        const got = await desk.ask({ title: t("folder.otherVendor", { name: row.name }), text: t("folder.otherVendorText", { id: row.plugin, was: same.vendor, now: row.vendor }), ok: t(now ? "folder.update" : "ask.add"), red: true, fields: [{ name: "files", label: t("folder.files"), value: "no", options: [{ value: "no", label: t("folder.apart") }, { value: "yes", label: t("folder.inherit") }] }] });
        if (!got) continue;
        inherit = got.files === "yes";
      } else if (now && !await desk.ask({ title: t("folder.updateTitle", { name: row.name }), text: t("folder.updateText", { was: now.version, now: row.version, n: library.usersOf(row.plugin).length }), ok: t("folder.update"), fields: [] })) continue;
      await plugins.install(found, inherit);
      say(now ? "said.pluginUpdated" : "said.pluginAdded", { name: row.name, version: row.version });
    } catch (e) { fail(file.name, e); }
  }
}

export function usePluginActions() {
  const desk = useDesk(), files = useLibrary();
  /** What the plugin says about itself. Nobody has checked it. */
  const about = async (p: PluginRow) => {
    const [name, entry] = (p.origin === "standard" && Object.entries(files.catalog).find(([, e]) => e.id === p.plugin)) || [];
    const offer = files.offered.find((o) => o.id === p.plugin);
    let licenses: LicenseShown[] | undefined, missing = "";
    try {
      const opened = entry ? undefined : await plugins.installed(p.plugin, true), it = entry ?? catalogEntry(descriptorOf(opened!.module), "");
      licenses = licensesOf(it, opened ? (await packageOf(it, async () => opened)).files : textsOf(it), p.name);
    } catch (e) { missing = t("licenses.missing", { reason: reason(e) }); }
    return desk.ask({ title: `${p.name} ${p.version}`, text: [t("folder.vendor", { vendor: p.vendor }), `ID: ${p.plugin}`, `${p.form === "wasm" ? ".wasm" : ".soraotoplug"} · ${sizeText(p.size)}`, p.origin === "standard" ? t("folder.standardHint") : t("modules.users", { n: library.usersOf(p.plugin).length }), `SHA-256: ${p.sha256}`, ...(missing ? ["", missing] : [])].join("\n"), ok: t("screen.close"), tells: true, page: (name && DEVICES[name]) || offer?.manual, licenses, fields: [] });
  };
  /** Shows metadata of an offered plugin from `/plugins/marketplace.json` before downloading. */
  const aboutOffered = (offer: OfferedPlugin) => desk.ask({
    title: `${offer.displayName} ${offer.version}`,
    text: [
      t("folder.vendor", { vendor: offer.author }),
      `ID: ${offer.id}`,
      `${offer.format === "wasm" ? ".wasm" : ".soraotoplug"} · ${sizeText(offer.size)}`,
      offeredDescription(offer, String(i18n.global.locale.value)),
      t("folder.license", { license: offer.license }),
      offer.repository,
      `SHA-256: ${offer.sha256}`,
    ].filter(Boolean).join("\n"),
    ok: t("screen.close"),
    tells: true,
    page: offer.manual,
    fields: [],
  });
  /** Downloads and installs (or updates) an offered plugin chosen by the user. */
  async function getOffered(offer: OfferedPlugin) {
    const was = files.plugins.find((p) => p.origin === "user" && p.plugin === offer.id && !p.gone);
    try {
      const row = await files.downloadOffered(offer);
      if (row) say(was ? "said.pluginUpdated" : "said.pluginAdded", { name: row.name, version: row.version });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      fail(offer.displayName, e);
    }
  }
  async function remove(p: PluginRow) {
    const users = library.usersOf(p.plugin), own = files.resources.filter((r) => r.home === `user:${p.plugin}`), { titleOf } = await import("../core/library.ts");
    const got = await desk.ask({
      title: t("folder.removeTitle", { name: p.name }), ok: t("fragment.remove"), red: true, text: users.length ? t("folder.removeUsed", { n: users.length, songs: users.map((s) => titleOf(s) || t("song.untitled")).join("\n") }) : t("folder.removeUnused"),
      fields: own.length ? [{ name: "files", label: t("folder.ownFiles", { n: own.length, size: sizeText(own.reduce((n, r) => n + r.size, 0)) }), value: "keep", options: [{ value: "keep", label: t("folder.keep") }, { value: "drop", label: t("folder.dropToo") }] }] : [],
    });
    if (got) { await plugins.remove(p, got.files === "drop"); say("said.pluginRemoved", { name: p.name }); }
  }
  function pluginMenu(p: PluginRow, at: MouseEvent | HTMLElement, use: () => unknown) {
    desk.openMenu(at, [...(p.origin === "user" ? [{ label: t(p.kind === "instrument" ? "plugins.newTrack" : "plugins.newBus"), off: !!p.off || !files.open.song && files.open.sample === null, run: () => void use() }] : []), { label: t("folder.about"), run: () => void about(p) }, ...(p.origin === "standard" ? [] : [
      { label: t("folder.update"), run: () => void pick(".wasm,.soraotoplug", false).then(addPlugins) },
      { label: t(p.off ? "folder.on" : "folder.off"), run: () => void plugins.switch(p, !p.off).catch((e) => fail(p.name, e)) }, null,
      { label: t("menu.remove", { name: p.name }), red: true, run: () => void remove(p).catch((e) => fail(p.name, e)) }])]);
  }
  /** Lets the user choose a place of the plugin and a file for it. */
  async function addFile(home: string, name: string, at: HTMLElement) {
    try {
      const entry = await entryOf(home), slots = entry?.slots ?? [], served = home.startsWith("server:") ? useServer().state.files.filter((f) => f.home === home) : null;
      const offers = served ? slots.flatMap((s) => (s.downloads ?? []).filter((d) => !d.unavailable && !served.some((f) => f.path === `${s.id}/${d.name}`)).map((d) => ({ label: `${d.title} (${t("server.get")})`, run: () => void getFile(entry!, s.id, d) }))) : [];
      desk.openMenu(at, slots.length ? [...offers, ...slots.map((s) => ({
        label: `${s.name} (${s.extensions.map((e) => `.${e}`).join(" ")})`,
        async run() {
          try {
            for (const f of await pick(s.extensions.map((e) => `.${e}`).join(","), s.max_count > 1)) {
              let last = -1;
              const progress = (share: number) => {
                const pct = Math.floor(share * 100);
                if (pct === last) return;
                last = pct;
                files.setAdding(home, { name: f.name, share });
              };
              progress(0);
              try { await addToSlot(shelfOf(home), home, s, f.name, f, progress); }
              finally { files.setAdding(home, null); }
            }
          } catch (e) { fail(name, e); }
        },
      }))] : [{ label: t("folder.noSlots"), off: true, run() {} }]);
    } catch (e) { fail(name, e); }
  }
  function fileMenu(r: Resource, at: MouseEvent | HTMLElement, askName: (title: string, was: string) => Promise<string | undefined>, saveBlob: (name: string, body: Blob) => void) {
    const cut = r.path.indexOf("/"), folder = r.path.slice(0, cut), file = r.path.slice(cut + 1), preset = folder === PRESETS, shown = preset ? nameOfPreset(r) : file, end = /\.[^.]+$/.exec(file)?.[0] ?? "";
    desk.openMenu(at, [
      ...((r as ServerFile).consent ? [{ label: t("server.showTerms"), run: () => void showTerms(r as ServerFile) }] : []),
      ...(files.away.has(r.sha256) ? [{ label: t("folder.fetch"), run: () => bodies.far(r.sha256) }] : r.home.startsWith("server:") && !preset ? [] : [{ label: t("menu.saveFile"), run: () => void shelfOf(r.home).get(r.sha256).then((b) => b && saveBlob(file, b)).catch((e) => fail(shown, e)) }]),
      { label: t("menu.rename"), async run() { const name = await askName(t("ask.rename", { name: shown }), preset ? shown : file.slice(0, file.length - end.length)); if (!name) return; const path = preset ? presetPath(name) : `${folder}/${name.replace(/[\\/:\p{Cc}]/gu, "_")}${end}`; if (path !== r.path) await shelfOf(r.home).rename(r, path).catch((e) => fail(shown, e)); } }, null,
      { label: t("menu.remove", { name: shown }), red: true, async run() { if (await desk.ask({ title: t("ask.erase", { name: shown }), text: t(preset ? "folder.presetGone" : "folder.fileGone"), ok: t("ask.eraseOk"), red: true, fields: [] })) await shelfOf(r.home).drop(r).catch((e) => fail(shown, e)); } },
    ]);
  }
  return { pluginMenu, addFile, fileMenu, about, aboutOffered, getOffered };
}
