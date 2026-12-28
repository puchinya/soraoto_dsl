// The manual inside the app.
import { i18n, type Language } from "../i18n/index.ts";
import { session, studio } from "../core/page.ts";
import { type Manual, type PackedManual, unpacked } from "../core/manual.ts";
import { keysText } from "./actions.ts";
import { keysIn } from "./keys.ts";

const loaded = new Map<Language, Promise<Manual>>();
/** The manual in one language. It comes with the first use. */
export function manualIn(language: Language) {
  let manual = loaded.get(language);
  if (!manual) {
    manual = fetch(new URL(`manual/${language}.json`, document.baseURI)).then((r) => { if (!r.ok) throw new Error(`manual/${language}.json: HTTP ${r.status}`); return r.json() as Promise<PackedManual>; }).then(unpacked);
    loaded.set(language, manual);
    // A failed download may succeed the next time.
    manual.catch(() => loaded.delete(language));
  }
  return manual;
}
/** The keys as this computer writes them. */
export const withKeys = (html: string) => {
  const t = i18n.global.t, words = { space: t("keys.space"), press: t("keys.press"), drag: t("keys.drag"), double: t("keys.double") };
  return html.replace(/(<kbd data-keys="([^"]+)">)[^<]*/g, (_, tag: string, keys: string) => tag + keysIn(keysText(keys), words));
};
/** Makes a new song of an example. The open song stays as it is. */
export async function openExample(name: string, done: () => void) {
  let text: string | undefined;
  try { const { examples } = await manualIn(i18n.global.locale.value); text = Object.hasOwn(examples, name) ? examples[name] : undefined; }
  catch { session.say("error", "help.failed"); return; }
  if (text === undefined) { session.say("error", "help.unknown"); return; }
  await session.stop();
  await studio.addSong(text);
  done();
  session.say("ok", "help.opened");
}
