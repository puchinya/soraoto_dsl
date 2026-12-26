import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import vue from "@vitejs/plugin-vue";
import { type Connect, type Plugin, defineConfig } from "vite";
import { SIGN_IN, built, cloudflareHeaders, isolationHeaders, missing } from "./scripts/files.ts";

const types: Record<string, string> = { ".wasm": "application/wasm", ".json": "application/json; charset=utf-8" };

/** Sends every response but one with the headers that shared memory needs. */
const isolated: Connect.NextHandleFunction = (request, response, next) => {
  if (new URL(request.url ?? "/", "http://localhost").pathname !== SIGN_IN) for (const [name, value] of Object.entries(isolationHeaders)) response.setHeader(name, value);
  next();
};

/** Serves and deploys the engine and the plugins at the places that songs name in `import plugin`. */
function engineFiles(): Plugin {
  return {
    name: "soraoto-engine-files",
    configureServer({ middlewares }) {
      middlewares.use(isolated);
      middlewares.use((request, response, next) => {
        const served = new URL(request.url ?? "/", "http://localhost").pathname.slice(1), file = built.get(served);
        if (!file) return next();
        response.setHeader("Content-Type", types[path.extname(served)]);
        response.setHeader("Cache-Control", "no-store");
        response.end(readFileSync(file));
      });
    },
    configurePreviewServer({ middlewares }) { middlewares.use(isolated); },
    transformIndexHtml() { return [{ tag: "meta", attrs: { name: "google-client-id", content: process.env.GOOGLE_CLIENT_ID ?? "" }, injectTo: "head" }]; },
    generateBundle() {
      for (const [fileName, file] of built) this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
      this.emitFile({ type: "asset", fileName: "_headers", source: cloudflareHeaders });
      // Cloudflare is told to leave the names of pages alone, so it needs to hear which one is first.
      this.emitFile({ type: "asset", fileName: "_redirects", source: "/ /index.html 200\n" });
    },
  };
}

/** Tells the service worker which files the page needs. It runs last, because it names the contents of them all. */
function appFiles(): Plugin {
  return {
    name: "soraoto-app-files",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      handler({ dir }) {
        const all = readdirSync(dir!, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir!, path.join(e.parentPath, e.name)).replaceAll(path.sep, "/"));
        const needed = all.filter((file) => !/^(_|\.|sw\.js$|signin\.html$|licenses\.md$)/.test(file)).sort();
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
  define: { __ENGINE_ID__: JSON.stringify(engineId()) },
  plugins: [engineFiles(), vue(), appFiles()],
  worker: { format: "es" },
  build: { rolldownOptions: {
    input: { index: "index.html", signin: "signin.html", sw: "src/sw.ts" },
    // A service worker keeps its address, or the browser never finds the next version.
    output: { entryFileNames: ({ name }) => name === "sw" ? "sw.js" : "assets/[name]-[hash].js" },
  }, license: { fileName: "licenses.md" }, chunkSizeWarningLimit: 1000 },
  server: { host: "127.0.0.1", fs: { allow: [".", "../engine"] } },
  preview: { host: "127.0.0.1" },
});
