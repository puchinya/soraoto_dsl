// Search engines find every page of production and none of development.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cloudflareHeaders } from "../scripts/files.ts";
import { legalFolders, legalPages } from "../scripts/legal.ts";
import { manualFiles, manualFolders } from "../scripts/manual.ts";
import { SITE, robots, sitemap } from "../scripts/search.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const canonical = (html: string) => /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
const addresses = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
/** The places that a `_headers` file gives `noindex`. */
function hidden(headers: string) {
  let place = "";
  return headers.split("\n").flatMap((line) => { if (/^\S/.test(line)) place = line; return /^\s+X-Robots-Tag: noindex$/.test(line) ? [place] : []; });
}

test("only the places for development are kept out of the results", () => {
  assert.deepEqual(hidden(cloudflareHeaders), ["https://dev.soraoto.app/*"]);
  assert.deepEqual(hidden(read("../site/public/_headers")), ["https://wwwdev.soraoto.app/*"]);
});

test("the sitemap has every page that has a text of its own, by its canonical address", () => {
  const pages = [...manualFiles(), ...legalPages("")].flatMap(([file, body]) => (file.endsWith(".html") && !String(body).includes("location.replace(") ? [[file, String(body)]] : []));
  for (const [file, html] of pages) assert.equal(canonical(html), `${SITE}/${file.replace(/index\.html$/, "")}`);
  assert.deepEqual(addresses(sitemap([...legalFolders, ...manualFolders()])).sort(), [canonical(read("index.html")), ...pages.map(([, html]) => canonical(html))].sort());
  assert.deepEqual(addresses(read("../site/public/sitemap.xml")), ["en", "ja"].map((l) => canonical(read(`../site/public/${l}/index.html`))));
});

test("the entry of the introduction leads to each language, also without a script, and every page names the others", () => {
  const languages = (html: string) => [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]), site = "https://www.soraoto.app/";
  const pages = ["", "ja/", "en/"].map((folder) => [folder, read(`../site/public/${folder}index.html`)]);
  for (const [folder, html] of pages) {
    assert.equal(canonical(html), site + folder);
    assert.deepEqual(languages(html), [["ja", `${site}ja/`], ["en", `${site}en/`], ["x-default", site]]);
    for (const href of ["/ja/", "/en/", `${SITE}/privacy/`, `${SITE}/terms/`]) assert(html.includes(`<a href="${href}"`), `${folder || "/"}: ${href}`);
  }
});

test("robots.txt refuses nothing and names the sitemap", () => {
  for (const [text, site] of [[robots, SITE], [read("../site/public/robots.txt"), "https://www.soraoto.app"]]) {
    assert.doesNotMatch(text, /^Disallow/m);
    assert.match(text, new RegExp(`^Sitemap: ${site}/sitemap\\.xml$`, "m"));
  }
});

test("the app and the introduction page say what they are", () => {
  for (const file of ["index.html", "../site/public/index.html", "../site/public/ja/index.html", "../site/public/en/index.html"]) for (const name of ["description", "og:title", "og:description", "og:image"]) assert.match(read(file), new RegExp(`<meta (?:name|property)="${name}" content="[^"]+"`), `${file}: ${name}`);
});
