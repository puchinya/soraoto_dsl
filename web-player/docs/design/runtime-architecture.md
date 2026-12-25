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

```text
部品(src/components/) → store(src/stores/) → 処理(src/core/) → engine/
```

依存はこの一方向だけとする。`src/core/`は、Vue、Pinia、画面の要素を参照しない。ブラウザとエンジンに触れるものは、`Session`を作るときに外から渡す。Nodeの試験は、ここに代わりのものを渡す。

| ファイル | 担当 |
|---|---|
| `src/core/session.ts` | 画面の状態と、コンパイル、再生、編集の反映、書き出しの操作 |
| `src/core/audio.ts` | `AudioContext`の作成、再開、維持 |
| `src/core/song.ts` | 曲のコンパイルとplanの作成、画面に示す内容の取り出し。Nodeの試験と測定も使う |
| `src/core/player.ts` | 曲の読み込み、再生の操作、音声の描画 |
| `src/core/modules.ts` | WASMの取得 |
| `src/core/wav.ts`、`src/core/opus.ts` | 描画した音の符号化 |
| `src/core/highlight.ts` | 編集欄の語の種類。コンパイラの`lexer.ts`の定義を使う |
| `src/core/log.ts` | 動作の記録 |
| `src/core/page.ts` | 実際のブラウザとエンジンをつないだ`Session` |
| `src/stores/session.ts` | `Session`の状態を部品へ渡す |
| `src/components/` | 画面の部品。編集欄の設定は`editor.ts`、タイムラインの絵は`timeline.ts` |
| `src/i18n/` | 日本語と英語の文言 |
| `vite.config.ts` | 開発用サーバー、ビルド、応答のヘッダー、エンジンのファイルの配布 |
| `scripts/files.ts` | 配るエンジンのファイルの一覧と、応答のヘッダー |

エンジンの型は`engine/`から直接使い、写しを作らない。

## ビルド

Viteはファイルを1つにまとめ、名前と場所を変える。エンジンが`import.meta.url`から探すWorkerとAudioWorkletは、そのままでは見つからない。このため、`player.ts`が2つをそれぞれ1つのファイルにまとめさせ(`?worker&url`)、その場所を`createEngine`へ渡す。

`.wasm`と`catalog.json`は、`vite.config.ts`のプラグインが`wasm/`の下へ配る。曲の`import plugin`がこの場所を使うため、名前を変えない。代わりに、内容から作った識別子をURLに付ける。

`vue-tsc`はTypeScript 7で動かないため、`web-player/`の型の検査には6.0を使う。

## 再生の状態

画面の状態と操作は[仕様](../specs/player-behavior.md)が、その管理は[画面の設計](ui-design.md)が扱う。

再生位置とメーターは、エンジンが返す「聞こえている位置」から求め、経過時間からは求めない。画面の更新は、音の処理に影響しない。

`AudioContext`は、iOSの制限のため、Playの操作の中で待たずに作る。下の層が、これを閉じてはならない。
