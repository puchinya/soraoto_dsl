# soraoto 再生エンジン

[エンジンの設計](../docs/design/engine/playback-engine-design.md)に基づくRustのエンジン。`web-player/`には依存しない。段階1ではプラグインに必要なものを用意した。エンジン本体は次の段階で加える。

| 場所 | 内容 |
|---|---|
| `crates/soraoto-plugin-abi` | Plugin ABI 1.0の構造体とCBORの符号化 |
| `crates/soraoto-plugin-sdk` | `Plugin` trait、ライフサイクル、制御、パラメータとイベントによる区間分け |
| `crates/soraoto-plugin-build` | ビルドスクリプトの補助。`descriptor.json`からCBORとRustの表を作る |
| `crates/soraoto-dsp` | SIMDの数学関数、遅延線、雑音 |
| `examples/tone`、`examples/echo` | 最小の音源とエフェクト |
| `examples/faults` | 指定したABIの規則を1つ破る、検査スクリプトの試験用プラグイン |
| `gate/` | [段階0の検証](gate/README.md) |

必要なもの: rustup(初回に、固定したnightlyを導入する)、Node、`wasmtime`を入れたPython 3.10以降。出力はすべて`build/`に置く。

```bash
python3 -m venv build/abi-venv
```

```bash
build/abi-venv/bin/pip install wasmtime
```

```bash
PYTHON=build/abi-venv/bin/python node engine/test.mjs
```

`node engine/build.mjs`は、モジュールを`build/engine/`へビルドするだけである。
