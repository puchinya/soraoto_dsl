// The window that shows the files of Google Drive. The editor is isolated for shared memory, so the page of Google cannot
// be shown in it. This window gets the key from an open tab, and answers with the IDs of the files that the user chose.
import { CLIENT, KEYS, PICKER, PICKS, PROJECT } from "./core/sync/client.ts";
import type { Channel } from "./core/library.ts";
import { Key } from "./core/sync/key.ts";
import { i18n } from "./i18n/index.ts";

/** What the tab wants. `folder` is where to begin. */
export interface Wish { many: boolean; folder: string | null }
interface View { setIncludeFolders(on: boolean): View; setSelectFolderEnabled(on: boolean): View; setOwnedByMe(on: boolean): View; setParent(id: string): View; setMode(mode: string): View }
interface Builder { addView(view: View): Builder; enableFeature(feature: string): Builder; setAppId(id: string): Builder; setOAuthToken(token: string): Builder; setDeveloperKey(key: string): Builder; setLocale(locale: string): Builder; setTitle(title: string): Builder; setSize(width: number, height: number): Builder; setCallback(f: (answer: { action: string; docs?: { id: string }[] }) => void): Builder; build(): { setVisible(on: boolean): void } }
interface Picker { PickerBuilder: new () => Builder; DocsView: new (view?: string) => View; ViewId: { DOCS: string }; DocsViewMode: { LIST: string }; Feature: { MULTISELECT_ENABLED: string }; Action: { PICKED: string; CANCEL: string; ERROR: string } }
type Google = { gapi: { load(name: string, o: { callback(): void; onerror(): void }): void }; google: { picker: Picker } };

const { t } = i18n.global, at = (id: string) => document.getElementById(id)!, say = (text: string) => { at("state").textContent = text; }, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
document.title = at("title").textContent = t("pick.title");
at("about").textContent = t("pick.about");

const id = new URLSearchParams(location.hash.slice(1)).get("pick"), key = new Key(new BroadcastChannel(KEYS) as unknown as Channel), picks = new BroadcastChannel(PICKS);
/** Asks the open tabs for the key and for what to choose. Null when the tab is gone. */
async function asked(): Promise<{ token: string; wish: Wish } | null> {
  let wish: Wish | null = null;
  picks.onmessage = ({ data }) => { if (data?.id === id && data.wish) wish = data.wish; };
  for (let i = 0; i < 50; i++) {
    if (!key.token) key.ask();
    if (!wish) picks.postMessage({ id, ready: true });
    await wait(60);
    if (key.token && wish) return { token: key.token, wish };
  }
  return null;
}
function load() {
  return new Promise<Picker>((done, fail) => {
    const script = document.createElement("script"), all = globalThis as unknown as Google;
    script.src = "https://apis.google.com/js/api.js";
    script.onerror = () => fail(new Error("no script"));
    script.onload = () => all.gapi.load("picker", { callback: () => done(all.google.picker), onerror: () => fail(new Error("no picker")) });
    document.head.append(script);
  });
}
async function start() {
  if (!id || !CLIENT || !PICKER) { say(t("sync.unready")); return; }
  say(t("pick.loading"));
  const got = await asked();
  if (!got) { say(t("pick.lost")); return; }
  const { token, wish } = got, p = await load(), view = () => new p.DocsView(p.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false).setMode(p.DocsViewMode.LIST);
  const builder = new p.PickerBuilder().setAppId(PROJECT).setOAuthToken(token).setDeveloperKey(PICKER).setLocale(i18n.global.locale.value).setTitle(t("pick.title"));
  if (wish.folder) builder.addView(view().setParent(wish.folder));
  builder.addView(view().setOwnedByMe(true)).addView(view().setOwnedByMe(false));
  if (wish.many) builder.enableFeature(p.Feature.MULTISELECT_ENABLED);
  // The sizes that Google allows.
  builder.setSize(Math.max(566, Math.min(1051, innerWidth - 20)), Math.max(350, Math.min(650, innerHeight - 20))).setCallback(({ action, docs = [] }) => {
    if (action === p.Action.PICKED) { picks.postMessage({ id, files: docs.map((d) => d.id) }); setTimeout(() => window.close(), 300); }
    else if (action === p.Action.CANCEL) window.close();
    else if (action === p.Action.ERROR) say(t("pick.failed"));
  }).build().setVisible(true);
  say("");
}
start().catch(() => say(t("signin.noScript")));
