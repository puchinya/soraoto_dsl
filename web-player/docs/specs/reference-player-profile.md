# Web Playerの対応範囲

## 版の軸

対象は次のとおり。

- 言語: soraotoDSL Draft v0.5
- Component ABI: `soraoto:component@1.0.0`
- Plugin ABI: `1.0`

3つは独立しており、1つを変えても、ほかが自動的に変わることはない。

## 対応範囲

| 対象 | Web Playerの約束 |
|---|---|
| リアルタイムのPluginのimport | `import plugin`だけ |
| 基本の音符のDSL | 対応 |
| Harmony、`follow`、和声から作る組み込みの生成器 | 対応 |
| `let`、NotesFragment/DrumFragment、PatternFn | 対応 |
| 歌詞のDSLと、歌のPerformance IRへの変換 | 対応 |
| Track/Bus/Masterのグラフ、send、サイドチェーン | 対応 |
| 参照用の曲が使うオートメーションとモジュレーション | 対応 |
| 共有音源(`instrument -> 名前`、仕様§34.4) | 対応 |
| 音声クリップ | コンパイルだけ。再生と音声の書き出しでは、エラーを表示する |
| 標準のSidechain/StereoDelayのComponent | 対応 |
| 利用者が書いた任意のmacroの本体 | 一部だけ。メタデータは保つが、軽量なブラウザ用のコンパイラは、任意のmacroの本体をすべて実行できるわけではない |
| 第三者の任意のJavaScript Component | 汎用の機能としては対応しない。参照用と標準のComponentだけに対応 |
| 一般のWASM Component Modelの読み込み | 非対応 |
| WASM Plugin ABI 1.0 | `plugin-host-profile.md`の範囲で対応 |
| ネイティブ/VSTプラグイン | ブラウザでは非対応 |
| MIDI/GarageBand/WAVの書き出し | `export-behavior.md`と、下のずれの範囲で対応 |

DSL、Pattern、Macro、Componentのコンパイル時の処理は、Resolved Project IRの境界のコンパイル側にとどめる。再生エンジンは、解決済みの実行時の状態とイベントだけを受け取る。

## 既知の適合の不足

実装のずれを記録する。移植可能な仕様を再定義するものではない。

### MIDI

`engine/compiler/midi.mjs`は、PPQを480に固定している。§52.6は、既定値960の`MidiExportV1.ppq`を設定できると定める。

ピッチベンドの設定は、RPNの感度を24半音までに抑え、ドラム以外のトラックごとに1つのMIDIチャンネルを使う(共有音源を除く。§52.6)。§52.8は、半端な音高と音符ごとの表情にMPEの動作を定め、既定のMPEのベンド範囲を±48半音とする。

歌詞の書き出しは、ブラウザ固有の歌詞、メリスマ、フレーズのメタデータを使い、§52.8.1のすべての規則を正確に実装してはいない。

### 共有音源

`same_key`を省略したときの既定値(§34.4)は、楽器の分類ではなく、presetかPluginの名前で決める。`piano`、`grand`、または区切られた`ep`を含めば`merge`になる。

### `control`

ピアノの4つのペダル(`control piano.sustain`など)だけに対応する。ほかの`control`は、警告を出して無視する。

### オートメーション

最初の点より前は、書かれた値を使う。値を書いていないパラメータでは、プリセットの値ではなく最初の点の値になる。CC 1、CC 74などの割り当てのないCCと、対象のない`modulation`は、警告を出して無視する。

### サステインペダル

トラックの`sustain`のオートメーションとCC 64は、オンとオフの切り替えとして扱う。0.5(CCでは64)以上を踏んだ状態とし、各点は次の点まで保ち、最初の点より前は離した状態とする。CC 64はオートメーションに優先する。`sustain_pedal`パラメータを持つ楽器はペダルそのものを受け取り、共鳴もする。ほかの楽器では、プレーヤーが音符を延ばす。踏んだまま残ったペダルは、最後の音符の1拍後に離す。その拍で終わる音が先に止まるよう、ペダルは、書かれた時刻より最大50 ms遅れて楽器に届く。ハーフペダルは実装していない。

### WAV

`src/js/wav-export.js`は、ステレオかモノラルのRIFF PCMを16ビットか24ビットで書き出す。32ビット浮動小数点の出力、RF64/WAVE_FORMAT_EXTENSIBLE、決定的なTPDFディザー、任意のチャンネル配置、-1 dBFSへの正規化など、§52のWAVの約束のすべては実装していない。

### `soraoto.interface`

ブラウザの検査は、同梱のPluginに必要な宣言の範囲に対応する。移植可能なPlugin Interface Sourceの文法が許すすべての構文に対応するコンパイラではない。

これらの不足には実装の作業が必要である。文書の変更によって、今のブラウザの動作を移植可能な規範へ変えてはならない。
