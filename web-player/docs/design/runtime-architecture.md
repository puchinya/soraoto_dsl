# 実行時の構造

## 処理の境界

ブラウザは、コンパイル時の処理を音声スレッドの外で行う。

```text
.soraoto source
  -> browser compiler
  -> Resolved Project IR
  -> browser Audio/Event Graph
  -> Plugin binding / fallback binding
  -> AudioWorklet + Web Audio runtime
```

Pattern、Macro、Component、ソースの評価を、AudioWorkletの処理では実行しない。

## 担当

| ファイル | 担当 |
|---|---|
| `src/js/app.js` | トランスポートとセッションの進行、現在の`AudioContext` |
| `src/js/language.js` | `engine/compiler/`のコンパイラとMIDI変換の読み込み、MIDIファイルの保存 |
| `src/js/audio-graph.js` | グラフの構築と、グラフ単位の破棄 |
| `src/js/plugin-host.js` | Pluginを動かすAudioWorkletノード |
| `src/js/instrument-library.js` | WebAudioの代替の発音と、標準の楽器の解決 |

下の層が、アプリケーションの持つ`AudioContext`を閉じてはならない。

## リアルタイムのスケジュール

リアルタイム再生では、少しずつ先読みしてスケジュールする。長い曲の先の発音グラフを、一度にすべて作ってはならない。

待ち行列は定期的に処理し、近い将来の分だけをスケジュールする。画面の描画とメーターの更新は、音声のスケジュールより意図的に遅くする。

正確な時間の定数は`app.js`の実装の値である。設計として守るのは、量を限って少しずつスケジュールすることである。

## トランスポートのライフサイクル

画面が示すトランスポートの状態は、停止、準備中、再生中、描画/書き出し中のどれか1つである。再生の操作によって、グラフの構築が重なったり、2つのセッションが同時に動いたりしてはならない。

StopとDSLのソースの読み直しは、新しいグラフを有効にする前に、待っているスケジュールを無効にする。

## オフライン描画

オフライン描画は、同じ意味のグラフを`OfflineAudioContext`に構築し、解決済みのイベントをスケジュールして描画し、グラフを破棄する。WAVへの書き出しは別の最後の手順で、書き出しの仕様に従う。
