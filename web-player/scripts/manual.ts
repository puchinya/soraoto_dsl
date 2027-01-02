// The manual: its texts are in `manual/`, and the build makes the public pages and what the app shows from them.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { STANDARD } from "../../engine/compiler/library.ts";
import { SPOKEN } from "../../engine/compiler/mix.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import type { Value } from "../../engine/compiler/values.ts";
import { ICONS } from "../src/components/icons.ts";
import { KEYS, keysIn, keysOn } from "../src/components/keys.ts";
import { pieceAt } from "../src/core/highlight.ts";
import { type Manual, type ManualPage, type PackedManual, besides, sectionsOf, textOf } from "../src/core/manual.ts";
import { en } from "../src/i18n/en.ts";
import { ja } from "../src/i18n/ja.ts";
import { names } from "../src/i18n/names.ts";
import { built } from "./files.ts";
import { escape, markdown } from "./markdown.ts";
import { SITE } from "./search.ts";

export const LANGUAGES = { ja: "日本語", en: "English" };
export type Language = keyof typeof LANGUAGES;
const folder = new URL("../manual/", import.meta.url), all = Object.keys(LANGUAGES) as Language[];
const read = (path: string) => readFileSync(new URL(path, folder), "utf8");
const words: Record<Language, Record<"title" | "find" | "contents" | "shut" | "leave" | "app" | "language" | "tip" | "caution" | "open" | "before" | "after" | "first" | "some" | "none" | "failed" | "here" | "key" | "does" | "control" | "about" | "until" | "usual" | "choices" | "effect" | "still" | "preset" | "sound" | "argument" | "needed" | "nothing", string>> = {
  ja: { title: "マニュアル", about: "Soraotoで曲を作る手順と、困ったときの対処を調べられます。", find: "マニュアルを検索", contents: "目次", shut: "目次を閉じる", leave: "検索を閉じる", app: "アプリを開く", language: "言語", tip: "ヒント", caution: "注意", open: "この例をアプリで開く", before: "前へ", after: "次へ", first: "はじめて1曲作る", some: "{n}件見つかりました", none: "見つかりませんでした。短い言葉で試してください。", failed: "検索を使えません。通信を確かめてください。", here: "このページの内容", key: "キー", does: "動作", control: "つまみ", effect: "働き", until: "〜", usual: "既定値", choices: "{n}種類", still: "オートメーションでは動かせない。", preset: "プリセット", sound: "音", argument: "引数", needed: "必ず書く", nothing: "なし" },
  en: { title: "Manual", about: "How to make songs with Soraoto, and what to do when something goes wrong.", find: "Search the manual", contents: "Contents", shut: "Close the contents", leave: "Close the search", app: "Open the app", language: "Language", tip: "Tip", caution: "Caution", open: "Open this example in the app", before: "Previous", after: "Next", first: "Make your first song", some: "{n} found", none: "Nothing found. Try a shorter word.", failed: "The search does not work. Check the connection.", here: "On this page", key: "Key", does: "What it does", control: "Control", effect: "What it does", until: " to ", usual: "Default", choices: "One of {n}", still: "It cannot be automated.", preset: "Preset", sound: "Sound", argument: "Argument", needed: "Required", nothing: "None" },
};
/** The order of the pages, their parts, and other words to find them. */
interface Contents { series: string[]; parts: { id: string; title: Record<Language, string>; /** Its pictures need a network. */ away?: boolean; pages: { id: string; /** The chapter that begins with this page. */ chapter?: Record<Language, string>; words: Record<Language, string[]> }[] }[] }
const contents = (): Contents => JSON.parse(read("contents.json"));

/** The size of a WebP picture. */
export function webpSize(b: Buffer): [width: number, height: number] {
  const kind = b.toString("latin1", 12, 16);
  if (kind === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === "VP8X") return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (kind === "VP8L") { const bits = b.readUInt32LE(21); return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]; }
  throw new Error("not a WebP picture");
}
const icon = (name: string) => {
  if (!Object.hasOwn(ICONS, name)) throw new Error(`There is no icon ${name}`);
  const path: string = ICONS[name as keyof typeof ICONS], full = path.startsWith("*");
  return `<svg viewBox="0 0 24 24" class="icon${full ? " full" : ""}" aria-hidden="true"><path d="${full ? path.slice(1) : path}"/></svg>`;
};
/** `⌘ + Z / Ctrl + Z`. The app shows only the one of its computer. */
function keyText(keys: string, language: Language) {
  const names = { ja, en }[language].keys, [apple, other] = [true, false].map((a) => keysIn(keysOn(keys, a), names));
  return `<kbd data-keys="${escape(keys)}">${escape(apple === other ? apple : `${apple} / ${other}`)}</kbd>`;
}
function keyTables(language: Language) {
  const { keys, keyDoes } = { ja, en }[language] as { keys: Record<string, string>; keyDoes: Record<string, string> };
  return KEYS.map((g) => `<h2 id="${g.group}">${escape(keys[g.group])}</h2>\n<div class="table"><table><thead><tr><th scope="col">${words[language].key}</th><th scope="col">${words[language].does}</th></tr></thead><tbody>${g.keys.map(([k, what]) => `<tr><th scope="row">${keyText(k, language)}</th><td>${escape(keyDoes[what])}</td></tr>`).join("")}</tbody></table></div>`).join("\n");
}
function colored(text: string) {
  const state = { depth: 0 };
  return text.split("\n").map((line) => { let html = ""; for (let at = 0; at < line.length;) { const { end, kind } = pieceAt(line, at, state), piece = escape(line.slice(at, end)); html += kind ? `<span class="s-${kind}">${piece}</span>` : piece; at = end; } return html; }).join("\n");
}
// The instruments and effects. Names, ranges, choices and presets come from the catalog of the app, so that the manual has those of the app.
interface Control { path: string; name: string; type: string; min?: number; max?: number; unit: string; default: unknown; description: string; automation: string; values?: string[]; values_about?: string[] }
interface Listed { module: string; parameters: Control[]; presets: Record<string, unknown>; presets_about?: Record<string, string> }
/** The catalog is in English. These are the same descriptions in another language. */
type Said = Record<string, { parameters: Record<string, string>; choices?: Record<string, Record<string, string>>; presets?: Record<string, string> }>;
export const devices = (): Record<string, Listed> => JSON.parse(readFileSync(built.get("wasm/catalog.json")!, "utf8"));
export const descriptions = (): Said => JSON.parse(read("devices.ja.json"));
/** The first of parameters that differ only in their number: all bands of the EQ and all routes of SoraotoSynth do the same. */
export const firstOf = (path: string) => path.replace(/^(band|mod)\d_/, "$11_");
const UNITS: Record<string, Record<Language, string>> = { hz: { ja: " Hz", en: " Hz" }, db: { ja: " dB", en: " dB" }, seconds: { ja: "秒", en: " s" }, cent: { ja: "セント", en: " cents" }, semitone: { ja: "半音", en: " semitones" } };
const table = (head: string[], rows: string[][]) => `<div class="table"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
/** A long name breaks only after a `_`. */
const codeOf = (name: string) => `<code>${escape(name).replaceAll("_", "_<wbr>")}</code>`;
/** The names that `osc_*` or a whole name stand for, in the order of the catalog. */
function chosen(all: string[], wanted: string[], device: string) {
  const fits = (name: string, w: string) => (w.endsWith("*") ? name.startsWith(w.slice(0, -1)) : name === w), idle = wanted.find((w) => !all.some((name) => fits(name, w)));
  if (idle || !wanted.length) throw new Error(`${device} has no ${idle ?? "name here"}`);
  return all.filter((name) => wanted.some((w) => fits(name, w)));
}
/** `::parameters EQ band1_*` */
function parameterTable(device: string, wanted: string[], language: Language, used: Used) {
  const w = words[language], { parameters, module } = devices()[device], spoken = SPOKEN[module]?.defaults ?? {}, own = descriptions()[device], paths = chosen(parameters.map((p) => p.path), wanted, device), rows = paths.map((path) => parameters.find((p) => p.path === path)!);
  const missing = (what: string): never => { throw new Error(`devices.ja.json has no ${device} ${what}`); };
  // The heading of the table has said it when all of them begin with it.
  const lead = /^Only for \w+\. /.exec(rows[0].description)?.[0] ?? "", same = rows.every((p) => p.description.startsWith(lead)) ? lead.length : 0;
  // The Japanese app has Japanese names for most controls and choices (`src/i18n/names.ts`).
  const shown = names as unknown as Record<"band" | "parameters" | "parameterValues", Record<string, string>>, band = /^band(\d)_(\w+)$/;
  const nameOf = (p: Control) => { const [, n, what] = band.exec(p.path) ?? []; return language === "en" ? p.name : shown.band[what] ? `${n} ${shown.band[what]}` : shown.parameters[p.path] ?? p.name; }, choiceOf = (v: string) => (language === "ja" && shown.parameterValues[v] && shown.parameterValues[v].toLowerCase() !== v ? ` (${escape(shown.parameterValues[v])})` : "");
  const number = (v: unknown) => String(typeof v === "number" ? Number(v.toPrecision(4)) : v);
  used.parameters.push(...paths.map((p) => `${device}.${p}`));
  return table([w.control, w.effect], rows.map((p) => {
    const unit = UNITS[p.unit]?.[language] ?? "", usual = spoken[p.path] ?? p.default, about = language === "en" ? p.description.slice(same) : own?.parameters[p.path] ?? missing(p.path);
    const range = p.type === "bool" ? "<code>true</code>, <code>false</code>" : p.values ? w.choices.replace("{n}", String(p.values.length)) : `${number(p.min)}${w.until}${number(p.max)}${unit}`;
    const choices = p.values ? `<ul>${p.values.map((v, i) => `<li><code>${escape(v)}</code>${choiceOf(v)}: ${escape(language === "en" ? p.values_about?.[i] ?? "" : own?.choices?.[p.path]?.[v] ?? missing(`${p.path}.${v}`))}</li>`).join("")}</ul>` : "";
    const first = typeof usual === "number" ? `${number(usual)}${unit}` : `<code>${escape(number(usual))}</code>`;
    return [`${escape(nameOf(p))}<br>${codeOf(p.path)}`, `<small>${range} · ${w.usual} ${first}</small><br>${escape(about)}${p.automation === "none" && !/ automated/.test(about) ? `${language === "ja" ? "" : " "}${w.still}` : ""}${choices}`];
  }));
}
/** `::presets SoraotoSynth violin viola` */
function presetTable(device: string, wanted: string[], language: Language, used: Used) {
  const w = words[language], about = language === "en" ? devices()[device].presets_about : descriptions()[device]?.presets, names = chosen(Object.keys(devices()[device].presets), wanted, device);
  used.presets.push(...names.map((n) => `${device}.${n}`));
  return table([w.preset, w.sound], names.map((n) => { if (!about?.[n]) throw new Error(`nothing says what ${device}.${n} is`); return [codeOf(n), escape(about[n].replace(/\.$/, ""))]; }));
}
/** `::macro Swing`, and below it a row for each argument with what it does. The names and defaults are those of the compiler. */
function macroTable(macro: string, rows: string[][], language: Language) {
  const w = words[language], { parameters } = STANDARD[macro], named = rows.map(([n]) => n).join(" "), wanted = parameters.map((p) => `<code>${p.name}</code>`).join(" ");
  if (named !== wanted) throw new Error(`${macro} has ${wanted}, not ${named}`);
  return table([w.argument, w.usual, w.effect], parameters.map(({ name, type, default: v }, i) => {
    const about = rows[i][1], silent = Array.isArray(type) && type.find((t) => !about.includes(`<code>${t}</code>`));
    if (silent) throw new Error(`nothing says what ${silent} of ${macro} is`);
    return [rows[i][0], !v ? w.needed : v.t === "null" ? w.nothing : `<code>${escape(valueText(v))}</code>`, about];
  }));
}
/** The groups of the grammar in the specification, by the comment before each. */
const GRAMMAR: Record<string, string> = { file: "", settings: "設定", mix: "ミックス", reuse: "再利用", sections: "区間", notes: "音符とドラム", chords: "コード、曲線、歌詞", expressions: "Macroと式" };
/** The rules of the language by group, and `tokens`. They are those of the specification, so the manual cannot differ from it. */
export function grammar(): Record<string, string> {
  const spec = readFileSync(new URL("../../docs/specs/soraotoDSL/spec/01-language.md", import.meta.url), "utf8"), fence = (name: string) => new RegExp(`^\`\`\`${name}\\n([\\s\\S]*?)^\`\`\``, "m").exec(spec)![1].trim();
  const [first, ...rest] = fence("ebnf song").split(/^\(\* (.+) \*\)$/m), out: Record<string, string> = { file: first.trim(), tokens: fence("terminals") };
  for (let i = 0; i < rest.length; i += 2) {
    const group = Object.keys(GRAMMAR).find((g) => GRAMMAR[g] === rest[i]);
    if (!group) throw new Error(`the grammar has an unknown group ${rest[i]}`);
    out[group] = rest[i + 1].trim();
  }
  return out;
}
/** A default as a song has it. */
function valueText(v: Value): string {
  if (v.t === "list") return `[${v.v.map(valueText).join(", ")}]`;
  if (v.t === "beats") { const { n, d } = v.v.over(ratio(4)); return n ? `${n}/${d}` : "0"; }
  if (v.t === "pitch") return `${["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"][v.v % 12]}${Math.floor(v.v / 12) - 1}`;
  if (v.t === "range") return `${valueText(v.low as Value)}..${valueText(v.high as Value)}`;
  if (v.t === "name") return v.v;
  if (v.t === "int" || v.t === "float") return String(v.v);
  throw new Error(`there is no text for ${v.t}`);
}
/** Everything that the pages of one language say about the app: tests compare it with the app. */
export interface Used { labels: { page: string; text: string }[]; keys: { page: string; keys: string }[]; figures: Set<string>; /** The pictures that the app keeps to show them without a network. */ kept: Set<string>; snippets: { page: string; text: string }[]; /** What stands inside `macro … { }`. */ bodies: { page: string; text: string }[]; /** Groups of the grammar. */ grammar: string[]; /** `EQ.band1_gain`, and `EQ.warm` for a preset, as often as a table has it. */ parameters: string[]; presets: string[]; macros: string[] }

export function manualOf(language: Language): Manual & { used: Used } {
  const { parts, series } = contents(), ids = parts.flatMap((p) => p.pages.map((x) => x.id)), pages: Record<string, ManualPage> = {}, examples: Record<string, string> = {}, links: { page: string; to: string; section?: string }[] = [];
  const used: Used = { labels: [], keys: [], figures: new Set(), kept: new Set(), snippets: [], bodies: [], grammar: [], parameters: [], presets: [], macros: [] };
  for (const file of readdirSync(new URL(`${language}/`, folder))) if (!ids.includes(file.replace(/\.md$/, ""))) throw new Error(`manual/${language}/${file} is not in contents.json`);
  for (const part of parts) for (const { id, words: others } of part.pages) {
    try {
      const { html, headings } = markdown(read(`${language}/${id}.md`), {
        link(address) {
          const inside = /^([a-z0-9-]+)\.md(?:#([a-z0-9-]+))?$/.exec(address);
          if (inside) { links.push({ page: id, to: inside[1], section: inside[2] }); return `href="/manual/${language}/${inside[1]}/${inside[2] ? `#${inside[2]}` : ""}" data-page="${inside[1]}"${inside[2] ? ` data-section="${inside[2]}"` : ""}`; }
          if (!/^(?:https:\/\/|\/)/.test(address)) throw new Error(`unknown address ${address}`);
          return `href="${escape(address)}" target="_blank" rel="noopener"`;
        },
        label(text) { used.labels.push({ page: id, text }); return `<b>${escape(text)}</b>`; },
        keys(keys) { used.keys.push({ page: id, keys }); return keyText(keys, language); },
        icon,
        figure(shows, address) {
          const file = new RegExp(`^\\.\\./(figures/${language}/[a-z0-9-]+\\.webp)$`).exec(address)?.[1];
          if (!file) throw new Error(`unknown figure ${address}`);
          used.figures.add(file); if (!part.away) used.kept.add(file);
          const [width, height] = webpSize(readFileSync(new URL(file, folder)));
          return `<figure><a href="/manual/${file}" target="_blank" rel="noopener"><img src="/manual/${file}" alt="${escape(shows)}" width="${width / 2}" height="${height / 2}" loading="lazy"></a></figure>`;
        },
        code(text, about) {
          // A form with `…` is no text that compiles. What stands inside a macro is compiled by a test.
          if (about === "syntax") return `<pre class="syntax">${colored(text)}</pre>`;
          if (about === "macro") { used.bodies.push({ page: id, text }); return `<pre>${colored(text)}</pre>`; }
          const name = /^soraoto(?: example=([a-z0-9-]+))?$/.exec(about);
          if (!name) throw new Error(`unknown code ${about}`);
          if (!name[1]) { used.snippets.push({ page: id, text }); return `<pre>${colored(text)}</pre>`; }
          if (examples[name[1]] !== undefined) throw new Error(`there are two examples ${name[1]}`);
          examples[name[1]] = `${text}\n`;
          return `<div class="example"><pre>${colored(text)}</pre><a href="/#example=${name[1]}" target="_blank" rel="noopener" data-example="${name[1]}">${icon("play")}${words[language].open}</a></div>`;
        },
        block(text, rows) {
          const [name, device, ...wanted] = text.split(" ");
          if (name === "macro" && Object.hasOwn(STANDARD, device)) { used.macros.push(device); return macroTable(device, rows, language); }
          if (rows.length) throw new Error(`${text} takes no rows`);
          if (name === "grammar") { const rules = grammar()[device]; if (!rules) throw new Error(`the grammar has no ${device}`); used.grammar.push(device); return `<pre class="syntax">${escape(rules)}</pre>`; }
          if (text === "keys") return keyTables(language);
          if (!["parameters", "presets"].includes(name) || !Object.hasOwn(devices(), device)) throw new Error(`unknown block ${text}`);
          return (name === "parameters" ? parameterTable : presetTable)(device, wanted, language, used);
        },
        note: (kind, html) => `<aside class="note ${kind}"><b>${words[language][kind]}</b><p>${html}</p></aside>`,
      });
      const [first, ...others2] = headings;
      if (first?.level !== 1 || others2.some((h) => h.level === 1 || !h.id)) throw new Error("a page has one title, and a name such as {#name} for every other heading");
      const body = html.slice(html.indexOf("</h1>") + 5).trim(), lead = /^<p>([\s\S]*?)<\/p>/.exec(body)?.[1];
      if (!lead) throw new Error("a page begins with a sentence about it");
      const sections = sectionsOf(body), names = sections.map((s) => s.id), twice = names.find((n, i) => names.indexOf(n) !== i);
      if (twice) throw new Error(`there are two headings ${twice}`);
      pages[id] = { id, title: first.text, lead: textOf(lead), html: body, words: others[language], sections };
    } catch (e) { throw new Error(`manual/${language}/${id}.md: ${e instanceof Error ? e.message : e}`, { cause: e }); }
  }
  for (const { page, to, section } of links) if (!pages[to] || (section && !pages[to].sections.some((s) => s.id === section))) throw new Error(`manual/${language}/${page}.md: there is no ${to}${section ? `#${section}` : ""}`);
  for (const id of series) if (!pages[id]) throw new Error(`contents.json: there is no page ${id}`);
  return { parts: parts.map((p) => ({ id: p.id, title: p.title[language], pages: p.pages.map((x) => x.id), chapters: Object.fromEntries(p.pages.flatMap((x) => (x.chapter ? [[x.id, x.chapter[language]]] : []))) })), series, pages, examples, used };
}

function shell(language: Language, page: string | null, title: string, about: string, body: string, manual: Manual) {
  const w = words[language], own = page ? `${page}/` : "", list = manual.parts.map((p) => `<h2>${escape(p.title)}</h2><ul>${p.pages.map((id) => `${p.chapters[id] ? `<li class="chapter">${escape(p.chapters[id])}</li>` : ""}<li><a href="/manual/${language}/${id}/"${id === page ? ' aria-current="page"' : ""}>${escape(manual.pages[id].title)}</a></li>`).join("")}</ul>`).join("");
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/manual/style.css">
<title>${escape(title)} - Soraoto</title>
<meta name="description" content="${escape(about)}">
<link rel="canonical" href="${SITE}/manual/${language}/${own}">
${all.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}/manual/${l}/${own}">`).join("\n")}
<link rel="alternate" hreflang="x-default" href="${SITE}/manual/${page ? `en/${own}` : ""}">
<script type="module" blocking="render" src="/manual.js"></script>
</head>
<body>
<header class="bar"><a class="menu" href="#contents">${icon("panel")}<span>${w.contents}</span></a><a class="brand" href="/manual/${language}/"><img src="/icons/icon.svg" alt="" width="28" height="28">Soraoto <span>${w.title}</span></a>
<button type="button" class="seek" aria-label="${w.find}" aria-controls="find" aria-expanded="false" hidden>${icon("search")}</button>
<form id="find" role="search" hidden><input type="search" aria-label="${w.find}" placeholder="${w.find}" autocomplete="off" spellcheck="false"><div id="found" aria-live="polite" hidden data-some="${w.some}" data-none="${w.none}" data-failed="${w.failed}"></div><button type="button" class="leave" aria-label="${w.leave}">${icon("close")}</button></form>
<nav aria-label="${w.language}">${all.map((l) => `<a href="/manual/${l}/${own}" lang="${l}"${l === language ? ' aria-current="true"' : ""}>${LANGUAGES[l]}</a>`).join("")}</nav><a class="go" href="/">${w.app}</a></header>
<div class="frame${page ? "" : " home"}">
<nav class="contents" id="contents" aria-label="${w.contents}"><div class="top"><b>${w.contents}</b><a class="shut" href="#" aria-label="${w.shut}">${icon("close")}</a></div>${list}</nav><div class="veil"></div>
<main>
${body}
</main>
</div>
</body>
</html>
`;
}
function article(manual: Manual, language: Language, page: ManualPage) {
  const w = words[language], part = manual.parts.find((p) => p.pages.includes(page.id))!, { before, after } = besides(manual, page.id), inside = page.sections.filter((s) => s.id);
  const index = inside.length > 2 ? `\n<nav class="inside" aria-label="${w.here}"><b>${w.here}</b><ul>${inside.map((s) => `<li><a href="#${s.id}">${escape(s.title)}</a></li>`).join("")}</ul></nav>` : "", [lead, rest] = [page.html.slice(0, page.html.indexOf("</p>") + 4), page.html.slice(page.html.indexOf("</p>") + 4)];
  const to = (id: string | undefined, name: "before" | "after") => (id ? `<a class="${name}" href="/manual/${language}/${id}/"><small>${w[name]}</small>${escape(manual.pages[id].title)}</a>` : "");
  return `<p class="place"><a href="/manual/${language}/">${w.title}</a> › ${escape(part.title)}</p>
<article class="manual"><h1>${escape(page.title)}</h1>
${lead}${index}${rest}
</article>
<nav class="beside">${to(before, "before")}${to(after, "after")}</nav>`;
}
function home(manual: Manual, language: Language) {
  const w = words[language], link = (id: string) => `/manual/${language}/${id}/`;
  return `<div class="hero"><h1>${w.title}</h1><p>${w.about}</p></div>
<section><h2>${w.first}</h2><ol class="series">${manual.series.map((id) => `<li><a href="${link(id)}"><b>${escape(manual.pages[id].title.replace(/^.*?[::]\s*/, ""))}</b><span>${escape(manual.pages[id].lead)}</span></a></li>`).join("")}</ol></section>
${manual.parts.map((p) => `<section><h2>${escape(p.title)}</h2><ul class="cards">${p.pages.filter((id) => !manual.series.includes(id)).map((id) => `${p.chapters[id] ? `<li class="chapter">${escape(p.chapters[id])}</li>` : ""}<li><a href="${link(id)}"><b>${escape(manual.pages[id].title)}</b><span>${escape(manual.pages[id].lead)}</span></a></li>`).join("")}</ul></section>`).join("\n")}`;
}

/** Every file of the manual by its path from the page, without the script of the public pages. */
export function manualFiles() {
  const files = new Map<string, string | Buffer>();
  for (const language of all) {
    const { used, ...manual } = manualOf(language), w = words[language];
    files.set(`manual/${language}.json`, JSON.stringify({ ...manual, pages: Object.fromEntries(Object.entries(manual.pages).map(([id, { sections: _, ...page }]) => [id, page])) } satisfies PackedManual));
    files.set(`manual/${language}/index.html`, shell(language, null, w.title, w.about, home(manual, language), manual));
    for (const page of Object.values(manual.pages)) files.set(`manual/${language}/${page.id}/index.html`, shell(language, page.id, page.title, page.lead, article(manual, language, page), manual));
    for (const file of used.figures) files.set(`manual/${file}`, readFileSync(new URL(file, folder)));
    const kept = new URL(`figures/${language}/`, folder);
    if (existsSync(kept)) for (const file of readdirSync(kept)) if (!used.figures.has(`figures/${language}/${file}`)) throw new Error(`No page shows manual/figures/${language}/${file}`);
  }
  files.set("manual/style.css", `${read("content.css")}\n${read("pages.css")}`);
  files.set("manual/index.html", `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${words.en.title} - Soraoto</title>
<link rel="canonical" href="${SITE}/manual/">
<script>const l=(navigator.languages?.[0]??navigator.language??"").toLowerCase();location.replace("/manual/"+(/^ja\\b/.test(l)?"ja":"en")+"/")</script>
</head>
<body><p>${all.map((l) => `<a href="/manual/${l}/" lang="${l}">${words[l].title} (${LANGUAGES[l]})</a>`).join(" / ")}</p></body>
</html>
`);
  return files;
}
/** The files of `manual/` that the app keeps to show them without a network. */
export const manualInApp = () => new Set(all.flatMap((l) => [`manual/${l}.json`, ...[...manualOf(l).used.kept].map((f) => `manual/${f}`)]));
/** The folders that show a page. */
export const manualFolders = () => ["/manual", ...all.flatMap((l) => [`/manual/${l}`, ...contents().parts.flatMap((p) => p.pages.map((x) => `/manual/${l}/${x.id}`))])];
