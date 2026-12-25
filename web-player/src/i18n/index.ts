import { createI18n } from "vue-i18n";
import { en } from "./en.ts";
import { ja } from "./ja.ts";
import { names } from "./names.ts";

export const LANGUAGES = { ja: "日本語", en: "English" };
export type Language = keyof typeof LANGUAGES;
const KEY = "soraotoDSL.language";

/** The language that the user chose, else that of the browser. */
export function firstLanguage(kept: string | null, browser: string): Language {
  if (kept !== null && Object.hasOwn(LANGUAGES, kept)) return kept as Language;
  return browser.toLowerCase().startsWith("ja") ? "ja" : "en";
}

export const i18n = createI18n({ legacy: false, locale: firstLanguage(localStorage.getItem(KEY), navigator.language), fallbackLocale: "en", messages: { ja: { ...ja, ...names } as typeof ja, en } });
document.documentElement.lang = i18n.global.locale.value;

export function setLanguage(language: Language) {
  i18n.global.locale.value = language;
  document.documentElement.lang = language;
  try { localStorage.setItem(KEY, language); } catch { /* The choice lasts until the page closes. */ }
}
