# 実行時の構造

## 処理の境界

```text
.soraotoのソース
  -> engine/compiler/index.ts    コンパイル済みの曲と診断
  -> engine/compiler/plan.ts     エンジンへ渡すplanと、必要なプラグイン
  -> engine/host/engine.ts      Workerの起動、再生の操作、描画
  -> engine.wasm                 音源、エフェクト、ミックス
  -> AudioWorklet                できた音を出力へ渡すだけ
```

ここまでの順に、前の段の結果だけを受け取る。断片、Macro、ソースの評価は、最初の段で終わる。コンパイラの内部は[DSLコンパイラ設計](../../../docs/design/engine/dsl-compiler-design.md)、エンジンの内部は[エンジンの設計](../../../docs/design/engine/playback-engine-design.md)にある。再生と描画は、複数のWorkerが共有メモリの上で行う。

## 担当

| ファイル | 担当 |
|---|---|
| `src/js/app.js` | 画面、再生の状態、現在の`AudioContext` |
| `src/js/language.js` | コンパイラ、音源の情報(`catalog.json`)、MIDI変換の読み込み。`window.SoraotoCompiler`と`window.SoraotoMidi`として`app.js`に渡す |
| `src/js/song.mjs` | 曲のコンパイルとplanの作成、画面に示す内容の取り出し。Nodeの試験と測定も使う |
| `src/js/modules.mjs` | WASMの取得 |
| `src/js/player.mjs` | 曲の読み込み、再生の操作、音声の描画。`window.SoraotoPlayer`として`app.js`に渡す |
| `src/js/wav-export.js`、`src/js/opus-export.js` | 描画した音の符号化と保存 |
| `scripts/files.mjs` | 配るエンジンのファイルの一覧と、応答のヘッダー。開発用サーバーとビルドが共有する |

## 再生の状態

画面の状態と操作は[仕様](../specs/player-behavior.md)が、その管理は[画面の設計](ui-design.md)が扱う。

再生位置とメーターは、エンジンが返す「聞こえている位置」から求め、経過時間からは求めない。画面の更新は、音の処理に影響しない。

`AudioContext`は、iOSの制限のため、Playの操作の中で待たずに作る。下の層が、これを閉じてはならない。
