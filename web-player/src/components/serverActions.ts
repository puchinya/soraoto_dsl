// What the user can do with the sound server of this computer (spec §71).
import type { CatalogEntry } from "../../../engine/compiler/catalog.ts";
import { catalogEntry } from "../../../engine/compiler/catalog.ts";
import { descriptorOf } from "../../../engine/host/descriptor.ts";
import type { Download } from "../../../engine/host/types.ts";
import { pairIn } from "../../../engine/host/link.ts";
import { openPlugin, server, session } from "../core/page.ts";
import { packageOf } from "../core/plugin/packages.ts";
import type { Served, ServerFile } from "../core/plugin/server.ts";
import { i18n } from "../i18n/index.ts";
import { useDesk } from "../stores/desk.ts";
import { useServer } from "../stores/server.ts";
import { licensesOf } from "./licenses.ts";

const t = (key: string, values: Record<string, unknown> = {}) => i18n.global.t(key, values), reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const megabytes = (n: number) => (n < 1e6 ? `${n && Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${Math.round(n / 1e6)} MB` : `${(n / 1e9).toFixed(1)} GB`);
export const fails = (name: string) => (e: unknown) => { session.say("error", "status.plugin", { plugin: name, detail: reason(e) }); };
/** A plugin of the server with its parameters and its files. */
export async function servedEntry(id: string): Promise<CatalogEntry> { return catalogEntry(descriptorOf((await openPlugin(`server:${id}`)).module), `server:${id}`); }

async function termsOf(entry: CatalogEntry, d: Download) {
  const { files } = await packageOf(entry, () => openPlugin(entry.module)), terms = d.terms.map((x) => ({ title: x.title, lines: [], url: x.url, text: new TextDecoder().decode(files.get(x.file)) }));
  if (terms.some((x) => !x.text.trim())) throw new Error("its terms are not there");
  return terms;
}
const credit = (credits: string[]) => (credits.length ? [t("server.credit", { credit: credits.join(", ") })] : []);
/** Shows the terms and gets the file when the user agrees to them. */
export async function getFile(entry: CatalogEntry, slot: string, d: Download) {
  const desk = useDesk(), name = entry.about?.name ?? entry.id;
  try {
    const terms = await termsOf(entry, d);
    const got = await desk.ask({ title: t("server.getTitle", { name: d.title }), text: [d.description, `${d.name} · ${megabytes(d.size)}`, t("server.from", { host: new URL(d.url).host }), ...credit(d.credits)].filter(Boolean).join("\n"), ok: t("server.agree"), terms, fields: [] });
    if (got) await server.download(entry.id, slot, d.name);
  } catch (e) { fails(name)(e); }
}
/** The terms of a file that the user brought, when it is one that the plugin knows. */
export async function showKnown(entry: CatalogEntry, d: Download) {
  try { await useDesk().ask({ title: d.title, text: credit(d.credits).join("\n"), ok: t("screen.close"), tells: true, terms: await termsOf(entry, d), fields: [] }); }
  catch (e) { fails(entry.about?.name ?? entry.id)(e); }
}
/** The terms that the user has agreed to, as they were then. */
export const showTerms = (f: ServerFile) => useDesk().ask({ title: f.path.split("/").at(-1)!, text: t("server.agreedAt", { date: new Date(f.consent!.at).toLocaleString() }) + (f.consent!.credits.length ? `\n${t("server.credit", { credit: f.consent!.credits.join(", ") })}` : ""), ok: t("screen.close"), tells: true, terms: f.consent!.terms.map((x) => ({ title: x.title, lines: [], url: x.url, text: x.text })), fields: [] });

export async function aboutServed(p: Served) {
  try {
    const entry = await servedEntry(p.plugin), { files } = await packageOf(entry, () => openPlugin(entry.module));
    await useDesk().ask({ title: `${p.name} ${p.version}`, text: [t("folder.vendor", { vendor: p.vendor }), `ID: ${p.plugin}`, t("server.where")].join("\n"), ok: t("screen.close"), tells: true, licenses: licensesOf(entry, files, p.name), fields: [] });
  } catch (e) { fails(p.name)(e); }
}

// Other computers of the user (spec §71.9)

/** Only the user connects to a computer that somebody sent the address of. */
export async function pair(found: NonNullable<ReturnType<typeof pairIn>>) {
  if (!await useDesk().ask({ title: t("server.pairTitle"), text: t("server.pairText"), ok: t("server.pair"), page: "sound-server.md#phone", fields: [] })) return false;
  useServer().open = true;
  void server.reach(found.room, found.secret);
  return true;
}
/** The user has read the QR code and pastes its address, as a link opens the browser and not an app of the Home Screen. */
export async function pastePair() {
  const got = await useDesk().ask({ title: t("server.paste"), text: t("server.pasteText"), ok: t("server.pair"), fields: [{ name: "link", label: t("server.link"), value: "" }], check: (v) => (pairIn(v.link) ? null : t("server.badLink")) });
  const found = got && pairIn(got.link);
  if (found) { useServer().open = true; await server.reach(found.room, found.secret); }
}
export async function forget(room: string, name: string) {
  if (await useDesk().ask({ title: t("server.forgetTitle", { name }), text: t("server.forgetText"), ok: t("server.forget"), red: true, fields: [] })) await server.forget(room);
}
