# 書き出しの設計

- 仕様: [`../specs/export-behavior.md`](../specs/export-behavior.md)

## 流れ

```text
コンパイル済みの曲
  -> player.ts render()      エンジンのオフライン描画。128サンプルずつ集める
  -> formats.ts / stems.ts   gain、ディザー、量子化。曲全体か、トラックごと
  -> writers.ts              形式ごとの書き手(Writer)
       wav.ts                RIFF/WAVE
       codec.worker.ts       FLAC、WavPack、(必要なら)Opus。WASM
       opus.ts               ブラウザのAudioEncoderとOgg
  -> engine/compiler/midi.ts Standard MIDI File
  -> ブラウザのダウンロード
```

音声の書き出しの前に、再生用に読み込んだ曲を破棄する。CPUを分け合わないためである。描画中に障害が1回でも起きたら、例外にして書き出さない。

## 書き手

`Writer`は、すべての形式に共通の形である。`write`は順番に並んだサンプルを受け取り、`end`はファイルを返す。16ビットと24ビットは整数、32ビットは浮動小数点の、チャンネルを交互に並べた配列で渡す。

- gain、ディザー、丸め、切り取りは、書き手に渡す前に`quantize`(`wav.ts`)で行う。形式が変わっても、サンプルは変わらない。ディザーの乱数は、サンプルの番号から直接求める。
- `normalize`が`off`でなければ、先に全体のピークを調べる。
- 1回の書き出しごとに`writers()`を作り、終われば`close`でWorkerを止めて、WASMのメモリを返す。
- WAVのヘッダーは44バイト、32ビットでは`fact`を含む58バイトになる。

## WASMの符号化

- 部品は、別のリポジトリ[`soraoto_wasm_codecs`](https://github.com/puchinya/soraoto_wasm_codecs)で作り、そのリリースをnpmの依存として版を固定して使う。形式ごとに1つのWASMがあり、呼び出し方は共通である。中身は、各形式の公式のライブラリである。
- `codec.worker.ts`で動かし、画面を止めない。形式ごとのWASMは、最初に使うときに読み込む。オフラインでも使えるように、ほかの部品と一緒に、起動の後でブラウザに保存する。
- 1つの塊ごとに返事を待ってから次を渡すので、待ち行列はたまらない。`normalize: off`のステムだけは、描画が渡すままに送る。
- FLACは、最後にヘッダーを書き直す。Workerは、できた塊のその部分を書き換える。
- ライセンスの全文は、パッケージの`LICENSE`から、サードパーティライセンスのページに載せる。Viteの一覧はWorkerの中を含まないためである。

## ステム

- `withTaps`が、選んだchannelごとの取り出し口(`taps`)をplanに足す。エンジンは、取り出し口ごとにノードを1つ作り、Masterの遅延にそろえて、出力と同じ大きさのリングへ書く。すべてのステムを1回の描画で得る。
- 曲の`mute`は、faderより前の取り出し口では、取り出し口のgainとして掛ける。
- 共有メモリを使えないページでは、`far.worker.ts`が、取り出し口のブロックを曲のブロックの前に並べて送る。
- `player.ts`は65,536サンプルごとに`stems.ts`へ渡す。`normalize`が`off`なら、すぐに符号化してBlobにする。ほかは、浮動小数点のままBlobに置き、全ステムのピークが分かってから、同じgainで符号化する。曲の長さ×ステムの数のサンプルを、JavaScriptのメモリに持たないためである。
- WAVのZIPの大きさは、描画の前に計算し、4 GBを超えるなら始めない。ほかの形式は、できたファイルの大きさで調べる。
- 入れるファイルがWAVでも、ステムのZIPは圧縮しない。

## Opus

- `AudioEncoder`がOpusに対応しているかを調べ、対応していれば任せる。100 msずつ渡し、待ち行列が50を超えたら、減るまで待つ。対応していなければ、WASMのlibopusを使う。ブラウザの種類では決めない。
- `AudioEncoder`を使うときは、Oggのコンテナを自分で作る(RFC 7845、RFC 3533)。1ページに50パケットまで入れ、最後の位置を実際の長さにすることで、詰め物を取り除く対象にする。
- 符号化の遅れ(pre-skip)は、符号化器が返す`OpusHead`から読む。なければ312サンプルとする。
- 最後の半端なパケットと遅れの分を押し出すため、末尾に無音を足して渡す。

## ZIPで圧縮する

`CompressionStream`で圧縮したWAVを、`archive.ts`の`pack`でZIPに入れる。

## MIDI

`session.ts`が、[DSLコンパイラ](../../../docs/design/engine/dsl-compiler-design.md)の`buildMidi`の結果を保存する。書き出せない要素は、位置と一緒に診断として示す。音声の描画もエンジンも使わない。
