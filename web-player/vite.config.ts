import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import vue from "@vitejs/plugin-vue";
import { type Connect, type Plugin, defineConfig } from "vite";
import { GOOGLE_PAGES, built, cloudflareHeaders, cloudflareRedirects, isolationHeaders, missing } from "./scripts/files.ts";
import { handleRequest as handleMoreRelay } from "./worker/index.ts";
import { latest } from "./scripts/changelog.ts";
import { LEGAL, legalFolders, legalPages } from "./scripts/legal.ts";
import { manualInApp, manualFiles, manualFolders } from "./scripts/manual.ts";
import { robots, sitemap } from "./scripts/search.ts";

/** The list that Vite makes of the libraries. A page takes its place. */
const LICENSES = "bundled-licenses.md";
const types: Record<string, string> = { ".wasm": "application/wasm", ".soraotoplug": "application/zip", ".json": "application/json; charset=utf-8", ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp" };

/** Sends every response but those for Google with the headers that shared memory needs. */
const isolated: Connect.NextHandleFunction = (request, response, next) => {
  if (!GOOGLE_PAGES.includes(new URL(request.url ?? "/", "http://localhost").pathname)) for (const [name, value] of Object.entries(isolationHeaders)) response.setHeader(name, value);
  next();
};

/** Relays GET /plugins/marketplace/<sha256> in dev/preview servers using the same allow-list logic as Cloudflare Worker. */
function marketplaceRelay(rootDir: string): Connect.NextHandleFunction {
  return async (request, response, next) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/plugins/marketplace/")) return next();
    const res = await handleMoreRelay(new Request(url, { method: request.method ?? "GET" }), {
      ASSETS: {
        async fetch(input) {
          const p = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname.slice(1);
          const file = path.resolve(rootDir, p);
          if (!file.startsWith(rootDir + path.sep)) return new Response("Not Found", { status: 404 });
          try { return new Response(readFileSync(file), { status: 200, headers: { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" } }); }
          catch { return new Response("Not Found", { status: 404 }); }
        },
      },
    });
    response.statusCode = res.status;
    res.headers.forEach((value, name) => response.setHeader(name, value));
    if (!res.body) { response.end(); return; }
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        response.write(value);
      }
      response.end();
    } catch {
      reader.cancel().catch(() => {});
      response.destroy();
    }
  };
}

/** Serves and deploys the engine and the plugins at the places that songs name in `import plugin`. */
function engineFiles(): Plugin {
  return {
    name: "soraoto-engine-files",
    configureServer({ middlewares }) {
      middlewares.use(isolated);
      middlewares.use(marketplaceRelay(path.resolve(import.meta.dirname, "public")));
      middlewares.use((request, response, next) => {
        const served = new URL(request.url ?? "/", "http://localhost").pathname.slice(1), file = built.get(served);
        if (!file) return next();
        response.setHeader("Content-Type", types[path.extname(served)]);
        response.setHeader("Cache-Control", "no-store");
        response.end(readFileSync(file));
      });
    },
    // The tests also open the page as a server without the headers gives it.
    configurePreviewServer({ middlewares }) {
      if (!process.env.NO_ISOLATION) middlewares.use(isolated);
      middlewares.use(marketplaceRelay(path.resolve(import.meta.dirname, "dist")));
    },
    transformIndexHtml() { return [{ tag: "meta", attrs: { name: "google-client-id", content: process.env.GOOGLE_CLIENT_ID ?? "" }, injectTo: "head" }, { tag: "meta", attrs: { name: "google-api-key", content: process.env.GOOGLE_API_KEY ?? "" }, injectTo: "head" }, { tag: "meta", attrs: { name: "google-drive-folder", content: process.env.GOOGLE_DRIVE_FOLDER ?? "" }, injectTo: "head" }, { tag: "meta", attrs: { name: "introduction-site", content: process.env.INTRODUCTION_SITE ?? "" }, injectTo: "head" }, { tag: "meta", attrs: { name: "link-broker", content: process.env.LINK_BROKER ?? "" }, injectTo: "head" }, { tag: "meta", attrs: { name: "origin-trial-tokens", content: process.env.ORIGIN_TRIAL_TOKENS ?? "" }, injectTo: "head" }]; },
    generateBundle() {
      const folders = [...legalFolders, ...manualFolders()];
      for (const [fileName, file] of built) this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
      this.emitFile({ type: "asset", fileName: "_headers", source: cloudflareHeaders });
      this.emitFile({ type: "asset", fileName: "_redirects", source: cloudflareRedirects(folders) });
      this.emitFile({ type: "asset", fileName: "robots.txt", source: robots });
      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemap(folders) });
    },
  };
}

/** Serves and deploys the manual. */
function manual(): Plugin {
  return {
    name: "soraoto-manual",
    configureServer({ middlewares }) {
      middlewares.use((request, response, next) => {
        const { pathname } = new URL(request.url ?? "/", "http://localhost");
        if (pathname === "/manual.js") { request.url = "/src/manual.ts"; return next(); }
        // The styles that the app takes from this folder are for Vite.
        if (!pathname.startsWith("/manual/") || pathname === "/manual/content.css") return next();
        // The texts are read again each time, so a reload shows a change.
        let body;
        const file = pathname.slice(1) + (pathname.endsWith("/") ? "index.html" : "");
        try { body = manualFiles().get(file); } catch (e) { return next(e); }
        if (body === undefined) return next();
        response.setHeader("Content-Type", types[path.extname(file)]);
        response.setHeader("Cache-Control", "no-store");
        response.end(body);
      });
    },
    generateBundle() { for (const [fileName, source] of manualFiles()) this.emitFile({ type: "asset", fileName, source }); },
  };
}

/** Makes the pages about the changes, licenses, terms and privacy, and tells the service worker which files the page needs. It runs last, because it names the contents of them all. */
function appFiles(): Plugin {
  return {
    name: "soraoto-app-files",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      handler({ dir }) {
        const list = path.join(dir!, LICENSES);
        for (const [file, html] of legalPages(readFileSync(list, "utf8"))) { mkdirSync(path.dirname(path.join(dir!, file)), { recursive: true }); writeFileSync(path.join(dir!, file), html); }
        rmSync(list);
        const all = readdirSync(dir!, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir!, path.join(e.parentPath, e.name)).replaceAll(path.sep, "/"));
        const texts = manualInApp(), needed = all.filter((file) => !/^(_|\.|sw\.js$|signin\.html$|pick\.html$|manual\.js$|robots\.txt$|sitemap\.xml$)/.test(file) && !LEGAL.some((page) => file.startsWith(`${page}/`)) && (!file.startsWith("manual/") || texts.has(file))).sort();
        const hash = createHash("sha256");
        for (const file of needed) hash.update(file).update(readFileSync(path.join(dir!, file)));
        const addresses = needed.map((file) => file === "index.html" ? "./" : file.startsWith("wasm/") ? `${file}?v=${engineId()}` : file);
        const worker = path.join(dir!, "sw.js");
        writeFileSync(worker, `const __APP_FILES__=${JSON.stringify(addresses)},__APP_VERSION__="${hash.digest("hex").slice(0, 12)}";\n${readFileSync(worker, "utf8")}`);
      },
    },
  };
}

/** Names the contents of the engine files, so that a cache never gives the page those of another version. */
function engineId() {
  const absent = missing();
  if (absent.length) throw new Error(`Missing ${absent.join(", ")}. Run node engine/build.ts from the root of the repository first.`);
  const hash = createHash("sha256");
  for (const [served, file] of built) hash.update(served).update(readFileSync(file));
  return hash.digest("hex").slice(0, 12);
}

export default defineConfig({
  base: "./",
  // An unknown path is an error, not the page.
  appType: "mpa",
  define: { __ENGINE_ID__: JSON.stringify(engineId()), __PLAYER_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")).version), __LATEST__: JSON.stringify(latest()) },
  plugins: [engineFiles(), manual(), vue(), appFiles()],
  worker: { format: "es" },
  build: { rolldownOptions: {
    input: { index: "index.html", signin: "signin.html", pick: "pick.html", sw: "src/sw.ts", manual: "src/manual.ts" },
    // A service worker keeps its address, or the browser never finds the next version. The pages of the manual name their script themselves.
    output: { entryFileNames: ({ name }) => name === "sw" || name === "manual" ? "[name].js" : "assets/[name]-[hash].js" },
  }, license: { fileName: LICENSES }, chunkSizeWarningLimit: 1000 },
  server: { host: "127.0.0.1", fs: { allow: [".", "../engine"] } },
  preview: { host: "127.0.0.1" },
});
