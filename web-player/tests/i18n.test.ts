// Every text that the page asks for is there in both languages, and nothing else is.
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { createI18n } from "vue-i18n";
import { MACROS, STARTERS } from "../src/components/sounds.ts";
import { en } from "../src/i18n/en.ts";
import { ja } from "../src/i18n/ja.ts";
import { names } from "../src/i18n/names.ts";
import { catalog } from "../scripts/songs.ts";

type Tree = Record<string, Record<string, string>>;
const flat = (tree: Tree) => new Map<string, string>(Object.entries(tree).flatMap(([g, list]) => Object.entries(list).map(([k, v]) => [`${g}.${k}`, v] as const)));
const all = { ja: flat({ ...ja, ...names } as Tree), en: flat(en as unknown as Tree) }, words = flat(names as unknown as Tree);
assert.deepStrictEqual([...flat(ja as unknown as Tree).keys()].filter((k) => !all.en.has(k)), []);
assert.deepStrictEqual([...all.en.keys()].filter((k) => !all.ja.has(k)), []);
for (const [k, text] of all.en) assert.deepStrictEqual([...new Set(text.match(/\{\w+\}/g))].sort(), [...new Set(all.ja.get(k)!.match(/\{\w+\}/g))].sort(), `${k} has the same places`);

const files = ["../src/", "../src/components/", "../src/components/plugin/", "../src/core/", "../src/core/recording/", "../src/stores/", "../src/edit/", "../src/i18n/"].flatMap((f) => { const folder = new URL(f, import.meta.url); return readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile() && /\.(vue|ts)$/.test(e.name) && !/^(ja|en|names)\.ts$/.test(e.name)).map((e) => readFileSync(new URL(e.name, folder), "utf8")); }).join("\n");
const used = new Set<string>();
for (const [, k] of files.matchAll(/["'`]([a-z][A-Za-z]*\.\w+)["'`]/g)) if (all.en.has(k)) used.add(k);
for (const [, k] of files.matchAll(/\bt\(\s*["'`]([\w.]+)["'`]/g)) assert(all.en.has(k), `${k} is missing`);
for (const [, k] of files.matchAll(/\bsaid\(\s*["'`](\w+)["'`]/g)) { assert(all.en.has(`said.${k}`), `said.${k} is missing`); used.add(`said.${k}`); }
for (const [, k] of files.matchAll(/\brefuse\(\s*["'`](\w+)["'`]/g)) { assert(all.en.has(`refused.${k}`), `refused.${k} is missing`); used.add(`refused.${k}`); }
/** Groups whose names are put together. */
const built = new Set([...files.matchAll(/`(\w+)\.\$\{/g)].map(([, g]) => g));
assert.deepStrictEqual([...all.en.keys()].filter((k) => !used.has(k) && !words.has(k) && !built.has(k.split(".")[0])), [], "nothing is left over");

for (const name of Object.keys(catalog)) assert(all.en.has(`about.${name}`), `about.${name}`);
for (const s of STARTERS) assert(all.en.has(`sounds.${s.key}`), s.key);
for (const m of MACROS) assert(all.en.has(`macros.${m.name}`), m.name);

// Each of them can be shown, whatever signs it has.
for (const [locale, messages] of Object.entries({ ja: { ...ja, ...names }, en })) {
  const { t } = createI18n({ legacy: false, locale, messages: { [locale]: messages } as never }).global as unknown as { t(k: string, v: object): string };
  for (const [k, text] of all[locale as "ja"]) { const shown = t(k, Object.fromEntries([...text.matchAll(/\{(\w+)\}/g)].map(([, n]) => [n, "7"]))); assert((/\{'[{}]'\}/.test(text) || !/[{}]/.test(shown)) && shown !== k, `${locale} ${k}: ${shown}`); }
}
console.log("PASS texts in both languages");
