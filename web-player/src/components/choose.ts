// Every place that takes files asks here: from this device, or from Google Drive. Also what goes to Google Drive by itself.
import { ref } from "vue";
import { drive, endKey, openWindow, pickInDrive, saveFile, session } from "../core/page.ts";
import { CLIENT, DRIVE_FOLDER, PICKER, PROJECT } from "../core/sync/client.ts";
import type { Chosen } from "../core/sync/drive.ts";
import { sameScreen } from "../core/sync/login.ts";
import { takeChosen } from "../core/sync/picked.ts";
import { RemoteError } from "../core/sync/remote.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { i18n } from "../i18n/index.ts";

const t = (key: string, values: Record<string, unknown> = {}) => i18n.global.t(key, values);
/** The app on the Home Screen of an iPhone or iPad gets no answer from a window, so it takes files from the device only. */
export const DRIVE = !!CLIENT && !!PICKER && !!PROJECT && !sameScreen();

/** What goes to or comes from Google Drive now, for the banner. */
export interface Transfer { id: number; text: string; share: number; stop(): void }
export const transfers = ref<Transfer[]>([]);
/** Files that did not come. It stays until the user closes it, because the others may come and tell of themselves. */
export const refused = ref<string[]>([]);
let count = 0;
function transfer() {
  const id = ++count, control = new AbortController(), stop = () => control.abort();
  return {
    signal: control.signal,
    show(text: string, share: number) { const now = { id, text, share, stop }; transfers.value = transfers.value.some((x) => x.id === id) ? transfers.value.map((x) => (x.id === id ? now : x)) : [...transfers.value, now]; },
    end() { transfers.value = transfers.value.filter((x) => x.id !== id); },
  };
}
const TOLD = ["key", "offline", "busy", "full", "denied"];
function reason(e: unknown) {
  if (!(e instanceof RemoteError)) return e instanceof Error ? e.message : String(e);
  if (e.trouble === "key") endKey();
  return t(`pickFault.${TOLD.includes(e.trouble) ? e.trouble : "other"}`);
}

export interface Wanted {
  /** What the files may end with, like `.wav`. */
  endings: readonly string[];
  many: boolean;
  /** Types for the window of the device, beside the endings. */
  types?: string;
  /** The folder of Google Drive to begin in. */
  folder?(): string | null;
  known?(own: NonNullable<Chosen["own"]>, name: string): Promise<boolean>;
}
/** Without a choice nothing follows, here and below. */
export const fromDevice = ({ endings, types, many }: Wanted) => new Promise<File[]>((done) => { const input = document.createElement("input"); input.type = "file"; input.multiple = many; input.accept = [...endings, ...(types ? [types] : [])].join(","); input.onchange = () => done([...input.files ?? []]); input.click(); });
/** Only a click may call this, or the browser opens no window. */
export const fromDrive = ({ endings, many, folder, known }: Wanted) => new Promise<File[]>((done) => pickInDrive(() => ({ many, folder: folder?.() ?? null }), async (ids) => {
  const now = transfer();
  const fail = (text: string) => { refused.value = [...refused.value, text]; };
  refused.value = [];
  try {
    now.show(t("pick.asking"), 0);
    const files = await takeChosen(drive, ids, {
      endings, known, signal: now.signal, progress: (name, share) => now.show(t("pick.getting", { name }), share),
      wrong: (name) => fail(t("pick.wrong", { name, kinds: endings.join(" ") })), failed: (name, e) => fail(t("pick.refused", { name: name || t("pick.file"), detail: reason(e) })),
    });
    if (files.length) done(files);
  } catch { session.say("", "pick.stopped"); } finally { now.end(); }
}));

/** Where the user pressed last. A key has no place, and the focus tells it instead. */
let press: MouseEvent | null = null;
addEventListener("pointerdown", (e) => { press = e; }, true);
addEventListener("keydown", () => { press = null; }, true);
function beside(): MouseEvent | HTMLElement {
  const at = press ? (press.target as Element | null)?.closest?.("button") : document.activeElement;
  return at instanceof HTMLElement && at.isConnected ? at : press ?? document.body;
}
/** Asks where the files are, beside what was pressed. */
export function chooseFiles(wanted: Wanted): Promise<File[]> {
  if (!DRIVE) return fromDevice(wanted);
  return new Promise((done, fail) => useDesk().openMenu(beside(), [
    { label: t("pick.here"), icon: "display", run: () => void fromDevice(wanted).then(done, fail) },
    { label: t("pick.drive"), icon: "cloud", run: () => void fromDrive(wanted).then(done, fail) },
  ]));
}

/** Whether a person can open the folder of this app, or the one of a song, now. */
export const canOpen = (song?: string) => useLibrary().sync.mode !== "off" && drive.place(song) !== null;
export function openDrive(song?: string) { const url = drive.place(song); if (url) openWindow(url); }

/** Exported audio goes to Google Drive. When that fails or the user stops it, the sound comes to this device, so that it is never lost. */
export async function sendToDrive(body: Blob, name: string, type: string) {
  const now = transfer(), folder = t("pick.exports");
  const show = (share: number) => now.show(t("pick.sending", { name }), share);
  try {
    show(0);
    session.say("", "pick.sending", { name });
    await drive.sendExport(name, type, body, folder, { signal: now.signal, progress: show });
    session.say("ok", "pick.sent", { name, folder: DRIVE_FOLDER });
  } catch (e) {
    saveFile(body, name, type);
    if (now.signal.aborted) session.say("ok", "pick.sendStopped", { name }); else session.say("error", "pick.notSent", { name, detail: reason(e) });
  } finally { now.end(); }
}
