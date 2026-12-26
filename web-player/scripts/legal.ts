// The pages about licenses, terms and privacy. Their texts are in `legal/`, and the build makes the pages.
import { readFileSync } from "node:fs";
import { LEGAL } from "../src/components/legal.ts";

export { LEGAL };
type Page = typeof LEGAL[number];
type Language = "ja" | "en";
const LANGUAGES: Record<Language, string> = { ja: "日本語", en: "English" }, SITE = "https://soraoto.app";
const names: Record<Language, Record<Page | "app" | "language", string>> = {
  ja: { licenses: "ライセンス", "third-party-licenses": "サードパーティライセンス", terms: "利用規約", privacy: "プライバシーポリシー", app: "アプリを開く", language: "言語" },
  en: { licenses: "License", "third-party-licenses": "Third-party licenses", terms: "Terms of Service", privacy: "Privacy Policy", app: "Open the app", language: "Language" },
};
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const inline = (text: string) => escape(text).replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>').replace(/`([^`]+)`/g, "<code>$1</code>");

/** Headings, lists, paragraphs, links and code: what the texts in `legal/` use. */
export function markdown(source: string) {
  return source.trim().split(/\n{2,}/).map((block) => {
    const heading = /^(#{1,3}) (.+)$/.exec(block);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    if (block.startsWith("- ")) return `<ul>${block.split("\n").map((line) => `<li>${inline(line.slice(2))}</li>`).join("")}</ul>`;
    return `<p>${block.split("\n").map(inline).join("\n").replaceAll("  \n", "<br>\n")}</p>`;
  }).join("\n");
}

/** Each library of a list like the one that Vite makes: a heading with its name, and then its license as it is. */
export function libraries(list: string) {
  return list.split(/^## /m).slice(1).map((part) => {
    const [name] = part.split("\n", 1);
    return { name: name.trim(), text: part.slice(name.length).trim() };
  });
}

const css = `:root{color-scheme:light dark;--bg:#f7f7f5;--ink:#1f2124;--dim:#5c6066;--line:#d9dadc;--box:#ececea;--link:#b8361a}@media(prefers-color-scheme:dark){:root{--bg:#1f2124;--ink:#f1f1ef;--dim:#b9bbbf;--line:#3c3f44;--box:#2a2c30;--link:#ff8f76}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.8 system-ui,sans-serif}main{max-width:820px;margin:0 auto;padding:24px 20px 48px}header,footer,nav{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center}header{justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:12px}footer{border-top:1px solid var(--line);margin-top:40px;padding-top:16px;color:var(--dim);font-size:14px}a{color:var(--link);text-underline-offset:3px;overflow-wrap:anywhere}header>a{display:flex;gap:8px;align-items:center;font-weight:700;color:inherit;text-decoration:none}h1{font-size:28px;line-height:1.3;margin:32px 0 16px}h2{font-size:20px;margin:36px 0 8px}h3{font-size:16px;margin:28px 0 8px;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--box);border-radius:8px;padding:14px;font:13px/1.6 ui-monospace,monospace}code{overflow-wrap:anywhere;font-size:.9em}`;

function page(name: Page, language: Language, body: string, move = false) {
  const own = names[language], script = `const l=(navigator.languages?.[0]??navigator.language??"").toLowerCase();location.replace("/${name}/"+(/^ja\\b/.test(l)?"ja":"en")+"/")`;
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src ${move ? "'unsafe-inline'" : "'none'"}; img-src 'self'; base-uri 'none'; form-action 'none'">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<title>${own[name]} - soraoto</title>
<link rel="canonical" href="${SITE}/${name}/${move ? "" : `${language}/`}">
${Object.keys(LANGUAGES).map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}/${name}/${l}/">`).join("\n")}
<link rel="alternate" hreflang="x-default" href="${SITE}/${name}/">
<style>${css}</style>${move ? `\n<script>${script}</script>` : ""}
</head>
<body><main>
<header><a href="/"><img src="/icons/icon.svg" alt="" width="24" height="24">soraoto</a><nav aria-label="${own.language}">${Object.entries(LANGUAGES).map(([l, label]) => `<a href="/${name}/${l}/" lang="${l}"${l === language && !move ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav></header>
<article>
${body}
</article>
<footer><nav>${LEGAL.map((p) => `<a href="/${p}/${language}/">${own[p]}</a>`).join("")}<a href="/">${own.app}</a></nav></footer>
</main></body>
</html>
`;
}

/** Every page by its file. `bundled` is the list of the libraries in the app, as Vite makes it. */
export function legalPages(bundled: string) {
  const pages = new Map<string, string>(), pre = (text: string) => `<pre>${escape(text.trim())}</pre>`;
  const added: Partial<Record<Page, string>> = {
    licenses: `<h2>MIT License</h2>\n${pre(read("../LICENSE"))}`,
    "third-party-licenses": [...libraries(bundled), { name: "Rust standard library (MIT)", text: read("../engine/crates/soraoto-plugin-build/licenses/rust.txt") }, ...libraries(read("legal/rust.md"))].map(({ name, text }) => `<h3>${escape(name)}</h3>\n${pre(text)}`).join("\n"),
  };
  for (const name of LEGAL) {
    for (const language of ["ja", "en"] as const) pages.set(`${name}/${language}/index.html`, page(name, language, `${markdown(read(`legal/${language}/${name}.md`))}\n${added[name] ?? ""}`));
    pages.set(`${name}/index.html`, page(name, "en", `<h1>${names.en[name]}</h1>`, true));
  }
  return pages;
}

/** The `_redirects` file of Cloudflare. It is told to leave the names of pages alone, so it needs to hear what a folder shows. */
export const cloudflareRedirects = ["/ /index.html 200", ...LEGAL.flatMap((name) => ["", "/ja", "/en"].flatMap((part) => [`/${name}${part} /${name}${part}/ 301`, `/${name}${part}/ /${name}${part}/index.html 200`])), ""].join("\n");
