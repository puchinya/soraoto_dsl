# soraotoDSL Web Reference Player

soraotoDSL Draft v0.5の、ブラウザ用の参照実装。

## 実行

曲、WASMモジュール、AudioWorkletのコードをfetchするため、HTTPで開く。`file://`では動かない。

```bash
npm run dev
```

`http://localhost:5173/`を開く。

配布用の出力は次で作る。

```bash
npm run build
```

```bash
npm run preview
```

配布先でリアルタイムのWASM Pluginを再生するには、secure contextが必要である。

## ソースと実行時のデータ

コンパイラ([`../engine/compiler/`](../engine/README.md))がブラウザの中で動き、DSLのソースからProjectと`Resolved Project IR`をメモリ上に作る。どちらも一時的な実行時のデータで、保存形式ではない。ソースを読み直すと、再コンパイルして、DSLの設定からPluginのグラフを作り直す。

簡易保存用の`localStorage`の項目`soraotoDSL.source`には、エディターのソースだけを入れる。書いたプリセットの選択とパラメータの値は、そのソースに残る。導いたProject/IR、グラフ、Pluginの状態、実行時のパラメータの控えは、別に保存も復元もしない。

## 文書

- Web Playerの外部動作と対応範囲: [`docs/specs/README.md`](docs/specs/README.md)
- Web Playerの構造: [`docs/design/README.md`](docs/design/README.md)
- 移植可能なsoraotoDSLとPluginの規範仕様: [`../docs/specs/soraotoDSL/README.md`](../docs/specs/soraotoDSL/README.md)

## 検証

Web Playerの試験:

```bash
npm test
```

WASM Pluginのビルドと試験は、リポジトリの最上位で行う。

```bash
cmake -S wasm -B build/wasm -DCMAKE_TOOLCHAIN_FILE="$PWD/wasm/cmake/wasm32-clang.cmake"
```

```bash
cmake --build build/wasm
```

```bash
ctest --test-dir build/wasm --output-on-failure
```

`dist/`と`build/wasm/`は生成した出力である。
