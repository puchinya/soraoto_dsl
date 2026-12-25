# 段階0の検証

[エンジンの設計](../../docs/design/engine/playback-engine-design.md)が実際のRustのモジュールで成り立つことを、本体を作る前に確かめる。試験用であり、エンジンのコードではない。

- `plugin/`: `no_std`、SIMD、位置独立のプラグイン。変わる状態はすべて実体の領域に置く
- `host/`: 6ノードの連鎖1本を動かす、データフロー型のスケジューラー、先行計算のリング、AudioWorkletの出力口
- `isolated`のプラグイン用の、WASMからWASMへのコピーには、製品の`crates/soraoto-relay`を使う
- `web/`、`node.mjs`: ブラウザとNodeでの同じ検査

リポジトリの最上位で実行する(初回に、rustupが固定したnightlyを導入する)。

```bash
node engine/gate/build.mjs
```

```bash
node engine/gate/node.mjs
```

```bash
node engine/gate/serve.mjs
```

`http://localhost:5190/`を開き、検査が終わるのを待ってからRunを押す(8秒、無音)。モジュールはすべて`build/engine-gate/`に置く。
