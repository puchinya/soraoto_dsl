# Stage 0 gate

Checks that the [engine design](../../docs/design/engine/playback-engine-design.md) works with real
Rust modules before the engine is built on it. It is a test fixture, not engine code.

- `plugin/`: `no_std`, SIMD, position-independent plugin with all mutable state in the instance block
- `host/`: dataflow scheduler, look-ahead ring and AudioWorklet sink for one six-node chain
- `relay/`: wasm-to-wasm copy for `isolated` plugins
- `web/`, `node.mjs`: the same checks in browsers and Node

From the repository root (rustup installs the pinned nightly on first use):

```bash
node engine/gate/build.mjs
node engine/gate/node.mjs
node engine/gate/serve.mjs
```

Open `http://localhost:5190/`, wait for the checks, then press Play (eight seconds of quiet noise).
All modules go to `build/engine-gate/`.
