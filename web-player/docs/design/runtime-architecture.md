# 実行時の構造

## 処理の境界

```text
.soraotoのソース
  -> engine/compiler/index.mjs   コンパイル済みの曲(Resolved Project IR)
  -> engine/compiler/plan.mjs    エンジンへ渡すplanと、必要なプラグイン
  -> engine/host/engine.mjs      Workerの起動、再生の操作、描画
  -> engine.wasm                 音源、エフェクト、ミックス
  -> AudioWorklet                できた音を出力へ渡すだけ
```

ここまでの順に、前の段の結果だけを受け取る。Pattern、Macro、Component、ソースの評価は、最初の段で終わる。コンパイラの内部は[DSLコンパイラ設計](../../../docs/design/engine/dsl-compiler-design.md)、エンジンの内部は[エンジンの設計](../../../docs/design/engine/playback-engine-design.md)にある。再生と描画は、複数のWorkerが共有メモリの上で行う。

## 担当

| ファイル | 担当 |
|---|---|
| `src/js/app.js` | 画面、再生の状態、現在の`AudioContext` |
| `src/js/language.js` | コンパイラとMIDI変換の読み込み、MIDIファイルの保存 |
| `src/js/player.mjs` | プラグインの取得、曲の読み込み、再生の操作、音声の描画。`window.SoraotoPlayer`として`app.js`に渡す |
| `src/js/instruments.mjs` | 音源を書いていないトラックの音源の選択 |
| `src/js/wav-export.js`、`src/js/opus-export.js` | 描画した音の符号化と保存 |
| `scripts/files.mjs` | 配るWASMの一覧と、応答のヘッダー。開発用サーバーとビルドが共有する |

## 再生の状態

画面の状態と操作は[仕様](../specs/player-behavior.md)が、その管理は[画面の設計](ui-design.md)が扱う。

再生位置とメーターは、エンジンが返す「聞こえている位置」から求め、経過時間からは求めない。画面の更新は、音の処理に影響しない。

`AudioContext`は、iOSの制限のため、Playの操作の中で待たずに作る。下の層が、これを閉じてはならない。
