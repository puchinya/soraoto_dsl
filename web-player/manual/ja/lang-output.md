# 書き出しの設定

`render`はWAVの書き出し、`export midi`はMIDIの書き出しの設定です。どちらも省けます。

```syntax
render 名前 { 項目: 値 … }
export midi { 項目: 値 … }
```

## 例 {#example}

```soraoto example=lang-output
title: "書き出しの設定"
tempo: 100
key: C.major

track Lead { sound: SuperSynth.soft_lead }
track Bass { sound: SuperSynth.finger_bass }

render Main { format: wav  sample_rate: 44.1khz  bit_depth: 16bit  normalize: overload_only  tail_limit: 5s }
export midi { tracks: [Lead]  ppq: 480  mpe: off }

section A 2 {
  Lead { @4 c5 e5 g5 e5 | c5:4 | }
  Bass { @2 c2 g2 | c2:2 | }
}
```

聞こえ方: 鳴り方は変わりません。書き出すファイルだけが変わります。

## `render` {#render}

| 項目 | 値 | 書かないとき |
|---|---|---|
| `format` | `wav`だけ | `wav` |
| `sample_rate` | `44.1khz`など | [曲の設定](lang-song.md) |
| `bit_depth` | `16bit`、`24bit`、`32bit` | 曲の設定 |
| `normalize` | `off`は変えない。`overload_only`は、音割れする大きさのときだけ全体を下げる。`on`は、一番大きい所が−1 dBFSになるように、全体を上げるか下げる | `off` |
| `dither` | `tpdf`は、ビット深度を下げたときのひずみを、ごく小さなノイズで目立たなくする。`none`は何も足さない | `tpdf` |
| `tail_limit` | 曲が終わった後の余韻を、どこまで待つか。`5s`など | `10s` |
| `tracks` | `[Lead, Bass]`のような、書き出すトラックの並び。`group`、`bus`、`instrument`も書ける | 曲全体 |
| `dither_seed` | ディザリングのノイズの種類を決める番号。同じ番号なら、いつも同じノイズになる。0以上の整数 | `0` |
| `deterministic_dsp` | `true`で、いつも同じ音を作れるプラグインだけを使えるようにする | `false` |

- `render`は、違う名前でいくつも書けます。アプリの**WAVを書き出す**は、最初の1つを使います。
- アプリが書き出せるのは、16ビットか24ビットで、8〜192 kHzの、曲全体のWAVです。`32bit`や`tracks`を書くと、書き出せません。
- `tail_limit`は上限です。響きが先に消える曲では、長くしてもファイルは長くなりません。
- `dither`は、WAVだけに働きます。Opusには足しません。
- `deterministic_dsp: true`の曲で、いつも同じ音を作れるとは限らないプラグインを使うと、書き出せません。soraotoに入っている音源とエフェクトは、どれも使えます。
- `sample_rate`などを画面で決める方法は、[音声に書き出す](export-audio.md)にあります。

## `export midi` {#midi}

| 項目 | 値 | 書かないとき |
|---|---|---|
| `tracks` | 書き出すトラックの並び | ノートのある全トラック |
| `ppq` | 4分音符を何等分して記録するか。96〜32767 | `960` |
| `mpe` | ノートごとのピッチの動きを、別々のチャンネルに分けるか。`off`、`on`、`auto` | `auto` |

`auto`は、分ける必要のあるトラックだけを分けます。`off`にすると、ノートごとのピッチ、プレッシャー、ティンバーの動きのある曲は、書き出せません。

## 関連するページ {#related}

- [音声に書き出す](export-audio.md)
- [MIDIに書き出してほかのソフトで使う](export-midi.md)
