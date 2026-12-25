// What the development server and the deployment have in common.
import { readdirSync } from "node:fs";

/** TypeScript modules of the engine that the page loads, from `engine/`. They are served as `.js`. */
export const engineModules = [
  ...["engine", "thread", "worker", "sink", "cbor"].map((name) => `host/${name}`),
  ...readdirSync(new URL("../../engine/compiler/", import.meta.url)).filter((file) => /^\w+\.ts$/.test(file)).map((file) => `compiler/${file.slice(0, -3)}`),
];

/** Files that `node engine/build.ts` makes: served path and file from the root of the repository. */
export const built = new Map([
  ["wasm/catalog.json", "build/engine/catalog.json"],
  ["wasm/engine.wasm", "build/engine/engine-wasm.wasm"],
  ["wasm/relay.wasm", "build/engine/relay.wasm"],
  ["wasm/plugins/dsp/super-synth/plugin.wasm", "build/engine/super-synth.wasm"],
  ["wasm/plugins/dsp/drum-machine/plugin.wasm", "build/engine/drum-machine.wasm"],
]);

/** Every response needs these, or the browser gives the page no shared memory. */
export const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};
