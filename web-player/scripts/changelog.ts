// What changed in each version. The texts are in `changelog/`. The app takes only the newest version with it, and the public page has them all.
import { readFileSync } from "node:fs";
import type { Release } from "../src/components/release.ts";
import { escape } from "./markdown.ts";

type Language = "ja" | "en";
const KINDS: Record<Language, string[]> = { ja: ["追加", "変更", "修正"], en: ["New", "Changed", "Fixed"] };

/** The newest version is the first. A line that is not understood is an error, so that nothing is left out unseen. */
export function releases(source: string, language: Language): Release[] {
  const all: Release[] = [];
  for (const [i, line] of source.split("\n").entries()) {
    const head = /^## (\d+\.\d+\.\d+) \((\d{4}-\d\d-\d\d)\)$/.exec(line), change = /^- ([^:]+): (.+)$/.exec(line);
    if (head) all.push({ version: head[1], date: head[2], changes: [] });
    else if (change && all.length && KINDS[language].includes(change[1])) all.at(-1)!.changes.push({ kind: change[1], text: change[2] });
    else if (line.trim() && !(i === 0 && line.startsWith("# "))) throw new Error(`changelog/${language}.md, line ${i + 1}: ${line}`);
  }
  return all;
}

/** The same versions, days and kinds of changes in both languages, and the version of the app on top. */
export function checked(all: Record<Language, Release[]>, version: string) {
  const shape = (language: Language) => JSON.stringify(all[language].map((r) => [r.version, r.date, r.changes.map((c) => KINDS[language].indexOf(c.kind))]));
  if (shape("ja") !== shape("en")) throw new Error("changelog/ja.md and changelog/en.md do not tell of the same changes.");
  if (all.ja[0]?.version !== version) throw new Error(`The newest version in changelog/ is ${all.ja[0]?.version}, but package.json has ${version}.`);
  return all;
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
export const changelog = () => checked({ ja: releases(read("changelog/ja.md"), "ja"), en: releases(read("changelog/en.md"), "en") }, (JSON.parse(read("package.json")) as { version: string }).version);
/** What the app itself shows. */
export function latest() { const { ja, en } = changelog(); return { ja: ja[0], en: en[0] }; }

export function changelogPage(language: Language) {
  const day = new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }), title = /^# (.+)$/m.exec(read(`changelog/${language}.md`))![1];
  return `<h1>${escape(title)}</h1>\n${changelog()[language].map((r) => `<h2 id="v${r.version}">${r.version} <time datetime="${r.date}">${day.format(new Date(r.date))}</time></h2>
<ul class="changes">${r.changes.map((c) => `<li><span>${escape(c.kind)}</span>${escape(c.text)}</li>`).join("")}</ul>`).join("\n")}`;
}
