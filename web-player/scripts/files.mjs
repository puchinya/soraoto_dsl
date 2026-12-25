// What the development server and the deployment have in common.

/** TypeScript modules of the engine that the page loads, from `engine/`. They are served as `.js`. */
export const engineModules = ["host/engine", "host/thread", "host/worker", "host/sink", "host/cbor"];

/** WebAssembly modules: served path and file from the root of the repository. `node engine/build.ts` makes them. */
export const modules = new Map([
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
