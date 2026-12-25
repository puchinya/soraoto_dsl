# soraoto playback engine

The Rust engine described in [the engine design](../docs/design/engine/playback-engine-design.md).
It does not depend on `web-player/`. Stage 1 provides what plugins need; the engine itself follows.

| Path | Contents |
|---|---|
| `crates/soraoto-plugin-abi` | Plugin ABI 1.0 structs and the CBOR codec |
| `crates/soraoto-plugin-sdk` | `Plugin` trait, lifecycle, control plane, parameter and event segmentation |
| `crates/soraoto-plugin-build` | Build-script helper: `descriptor.json` to CBOR and Rust tables |
| `crates/soraoto-dsp` | SIMD math, delay line, noise |
| `examples/tone`, `examples/echo` | A minimal instrument and effect |
| `examples/faults` | Fixture that breaks one ABI rule on request, for the checker's tests |
| `gate/` | [Stage 0 gate](gate/README.md) |

Requirements: rustup (it installs the pinned nightly on first use), Node, Python 3.10 or later with
`wasmtime`. All output goes to `build/`.

```bash
python3 -m venv build/abi-venv
```

```bash
build/abi-venv/bin/pip install wasmtime
```

```bash
PYTHON=build/abi-venv/bin/python node engine/test.mjs
```

`node engine/build.mjs` only builds the modules into `build/engine/`.
