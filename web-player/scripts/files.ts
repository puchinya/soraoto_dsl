// Files of the engine that the page loads.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Large optional standard plugins: served when built, and excluded from eager Service Worker precaching. */
const optional = new Map(Object.entries({
  "wasm/plugins/dsp/diff-singer/plugin.soraotoplug": "diff-singer.soraotoplug",
}).map(([served, file]) => [served, fileURLToPath(new URL(`../../build/engine/${file}`, import.meta.url))]));

export const lazyBuilt = new Set(optional.keys());

/** Files that `node engine/build.ts` makes, by the path from the page. */
export const built = new Map([
  ...Object.entries({
    "wasm/catalog.json": "catalog.json",
    "wasm/engine.wasm": "engine-wasm.wasm",
    "wasm/relay.wasm": "relay.wasm",
    "wasm/remote.wasm": "remote.wasm",
    "wasm/plugins/dsp/super-synth/plugin.soraotoplug": "super-synth.soraotoplug",
    "wasm/plugins/dsp/drum-machine/plugin.wasm": "drum-machine.wasm",
  }).map(([served, file]): [string, string] => [served, fileURLToPath(new URL(`../../build/engine/${file}`, import.meta.url))]),
  ...[...optional].filter(([, file]) => existsSync(file)),
]);

export const missing = () => [...built.values()].filter((file) => !existsSync(file));

/** This page signs in to Google in a window of its own, which the headers below would cut off. */
export const SIGN_IN = "/signin.html";
/** Every other response needs these, or the browser gives the page no shared memory. */
export const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/** The `_headers` file of Cloudflare: the headers above for every file but the sign-in page, and no search results for development. */
export const cloudflareHeaders = [
  "/*", ...Object.entries(isolationHeaders).map(([name, value]) => `  ${name}: ${value}`),
  SIGN_IN, ...Object.keys(isolationHeaders).map((name) => `  ! ${name}`),
  "https://dev.soraoto.app/*", "  X-Robots-Tag: noindex", "",
].join("\n");

/** The `_redirects` file of Cloudflare. It is told to leave the names of pages alone, so it needs to hear what a folder shows. */
export const cloudflareRedirects = (folders: string[]) => ["/ /index.html 200", ...folders.flatMap((f) => [`${f} ${f}/ 301`, `${f}/ ${f}/index.html 200`]), ""].join("\n");
