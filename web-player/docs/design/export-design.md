# 書き出しの設計

- 仕様: [`../specs/export-behavior.md`](../specs/export-behavior.md)

## 流れ

```text
コンパイル済みの曲
  -> player.ts render()      エンジンのオフライン描画。128サンプルずつ集める
  -> wav.ts                  RIFF/WAVE
  -> opus.ts                 Ogg Opus
  -> engine/compiler/midi.ts Standard MIDI File
  -> ブラウザのダウンロード
```

音声の書き出しの前に、再生用に読み込んだ曲を破棄する。CPUを分け合わないためである。描画中に障害が1回でも起きたら、例外にして書き出さない。

## WAV

44バイトのヘッダーと、16ビットか24ビットのPCMを1つのバッファへ書く。範囲を超えた値は切り取る。`normalize`が`off`でなければ、先に全体のピークを調べる。ディザーの乱数は、サンプルの番号から直接求める。

## Opus

- 符号化はブラウザの`AudioEncoder`に任せ、100 msずつ渡す。待ち行列が50を超えたら、減るまで待つ。
- Oggのコンテナは自分で作る(RFC 7845、RFC 3533)。1ページに50パケットまで入れ、最後の位置を実際の長さにすることで、詰め物を取り除く対象にする。
- 符号化の遅れ(pre-skip)は、符号化器が返す`OpusHead`から読む。なければ312サンプルとする。
- 最後の半端なパケットと遅れの分を押し出すため、末尾に無音を足して渡す。

## MIDI

`session.ts`が、[DSLコンパイラ](../../../docs/design/engine/dsl-compiler-design.md)の`buildMidi`の結果を保存する。書き出せない要素は、位置と一緒に診断として示す。音声の描画もエンジンも使わない。
