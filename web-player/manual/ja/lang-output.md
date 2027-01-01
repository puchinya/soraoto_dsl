# 書き出しの設定

`render`はオーディオの書き出し、`export midi`はMIDIの書き出しの設定です。どちらも省けます。

```syntax
render 名前 { 項目: 値 … }
export midi { 項目: 値 … }
```

## 例 {#example}

```soraoto example=lang-output
title: "書き出しの設定"
tempo: 100
key: C.major

track Lead { sound: SoraotoSynth.soft_lead }
track Bass { sound: SoraotoSynth.finger_bass }

render Main { format: wav  sample_rate: 44.1khz  bit_depth: 16bit  normalize: overload_only  tail_limit: 5s }
render Stems { tracks: [Lead, Bass]  format: flac  tap: pre_fader }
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
| `format` | ファイルの形式。`wav`、`flac`、`wavpack`。どれも音は同じで、`flac`と`wavpack`はファイルが小さい | `wav` |
| `sample_rate` | `44.1khz`など | [曲の設定](lang-song.md) |
| `bit_depth` | `16bit`、`24bit`、`32bit`。`flac`では`16bit`か`24bit` | 曲の設定 |
| `normalize` | `off`は変えない。`overload_only`は、音割れする大きさのときだけ全体を下げる。`on`は、一番大きい所が−1 dBFSになるように、全体を上げるか下げる | `off` |
| `dither` | `tpdf`は、ビット深度を下げたときのひずみを、ごく小さなノイズで目立たなくする。`none`は何も足さない | `tpdf` |
| `tail_limit` | 曲が終わった後の余韻を、どこまで待つか。`5s`など | `10s` |
| `tracks` | `[Lead, Bass]`のような、1つずつ書き出すトラックの並び。`group`、`bus`、`instrument`も書ける | 曲全体を1つにする |
| `tap` | `tracks`の音を取り出す位置。`post_fader`は音量とパンの後、`pre_fader`はエフェクトの後、`pre_effects`はエフェクトの前。`tracks`と一緒に書く | `post_fader` |
| `dither_seed` | ディザリングのノイズの種類を決める番号。同じ番号なら、いつも同じノイズになる。0以上の整数 | `0` |
| `deterministic_dsp` | `true`で、いつも同じ音を作れるプラグインだけを使えるようにする | `false` |

- `render`は、違う名前でいくつも書けます。`tracks`のない最初の1つは、アプリの**オーディオを書き出す**を開いたときの、最初の選択になります。
- `tracks`のある最初の1つは、**トラックをオーディオで書き出す**を開いたときの、最初の選択になります。使い方は、[トラックごとに書き出す](export-audio.md#stems)にあります。
- `32bit`は浮動小数点です。0 dBFSを超えた音も切り取らず、ディザリングもしません。`format: flac`と`bit_depth: 32bit`を一緒に使うと、エラーになります。曲の`bit_depth`が`32bit`のときも同じです。
- アプリが書き出せるのは、8〜192 kHzです。
- Opusは`format`に書けません。書き出す画面で選びます。
- `tail_limit`は上限です。響きが先に消える曲では、長くしてもファイルは長くなりません。
- `dither`は、Opusで書き出すときには働きません。
- `deterministic_dsp: true`の曲で、いつも同じ音を作れるとは限らないプラグインを使うと、書き出せません。Soraotoに入っている音源とエフェクトは、どれも使えます。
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
