# Plugin ABI checker

`soraoto_abi_check.py` checks a WASM module against
[Plugin ABI 1.0](../../docs/specs/soraotoDSL/spec/03-plugin-model.md#23-plugin-module-abi).
It is one file with no dependency on this repository: copy it into a plugin repository and record
the commit it came from. The output names the ABI version and the checker revision.

```bash
python3 soraoto_abi_check.py plugin.wasm
```

| Option | Effect |
|---|---|
| `--static-only` | Standard library only; does not run the plugin |
| `--json FILE` | Writes the results for CI |
| `--timeout SECONDS` | Limit for each group of dynamic checks |

The dynamic checks need Python 3.10 or later and `pip install wasmtime`.

| Exit code | Meaning |
|---|---|
| 0 | Conforming |
| 1 | Not conforming |
| 2 | Incomplete: wrong usage, or wasmtime is missing and `--static-only` was not given |

Not covered: several threads running one module, `f64` samples, modulation buffers, asset access,
and descriptor fields beyond those the Host needs to load and configure a plugin.
`test_soraoto_abi_check.py` proves that each rule detects its violation.
