// Texts that depend on numbers and times.
import { i18n } from "../i18n/index.ts";
import type { Message } from "../core/session.ts";
import { inJapanese } from "../i18n/problems.ts";
import { t } from "./actions.ts";

export function ago(at: number) {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return t("time.now");
  if (minutes < 60) return t("time.minutes", { n: minutes });
  if (minutes < 1440) return t("time.hours", { n: Math.floor(minutes / 60) });
  return new Date(at).toLocaleDateString(i18n.global.locale.value, { month: "long", day: "numeric" });
}
export const moment = (at: number) => new Date(at).toLocaleString(i18n.global.locale.value, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
/** What an edit answered, in the language of the screen. */
export const sayMessage = (m: Message) => t(m.key, i18n.global.locale.value === "ja" ? Object.fromEntries(Object.entries(m.values ?? {}).map(([k, v]) => [k, k === "detail" || k === "message" ? inJapanese(String(v)) : v])) : m.values ?? {});
export const STRENGTHS = ["!pp", "!p", "!mp", "!mf", "!f", "!ff"];
export const NOTES = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"];
/** The keys with up to 7 signs, from sharps to flats. */
export const KEYS_OF = { major: ["C#", "F#", "B", "E", "A", "D", "G", "C", "F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb"], minor: ["A#", "D#", "G#", "C#", "F#", "B", "E", "A", "D", "G", "C", "F", "Bb", "Eb", "Ab"] };
/** The usual meters, in groups. */
export const METERS = [["3/4", "4/4", "5/4", "6/8", "7/8", "12/8"], ["2/2"]];
