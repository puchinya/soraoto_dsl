# ループと使い回し

同じことを何度も書かないための書き方です。直す所が1か所で済みます。

## 例 {#example}

```soraoto example=dsl-reuse
title: "ループと使い回し"
tempo: 118
key: A.minor

let riff($top) = { @8 a2 a2 c3 a2 $top:2 g2:2 | }
let beat = drums {
  Kick:  x...x...x...x... |
  Snare: ....X.......X... |
}
let warm = effects { ChannelStrip { hpf_freq: 80hz  comp_ratio: 3 } }

macro Push($input: Notes, $level: Float) -> Notes {
  return $input |> Accent(every: 4, amount: $level) |> Humanize(timing: 4ms, velocity: 0.04, seed: 5)
}

track Drums { sound: SoraotoDrums.edm  gain: -4db }
track Bass { sound: SoraotoSynth.synth_bass  gain: -8db  effects { $warm } }
track Lead { sound: SoraotoSynth.pulse_lead  gain: -14db }
master { effects { Limiter { ceiling: -1db } } }

section A 8 {
  Drums { loop { $beat } }
  Bass { ( $riff(e3) | $riff(d3) | )*4 } |> Push(1.3)
  Lead { @2 a4 c5 | %*3 | e5 d5 | %*3 | bar 8 { @4 e5 d5 c5 b4 | } }
}
```

聞こえ方: 同じベースのリフが、1音だけ変わりながら続きます。リードは、最後の小節だけ動きが変わります。

## くり返す {#repeat}

| 書き方 | くり返すもの |
|---|---|
| `%`、`%*3` | 直前の小節 |
| `( … )*4` | かっこの中の小節 |
| `$riff*4` | 変数の中身 |
| `c4*4` | 1つのノート |
| `loop { … }` | セクションの終わりまで |
| `Chorus*2` | セクション。アレンジに書く |

数は、全部で鳴らす回数です。`bar 8 { }`や`bar 3..4 { }`は、くり返した後の、その小節だけを置き換えます。

## 変数 {#let}

`let`で名前を付け、`$`を付けて使います。

```soraoto
let riff($top) = { @8 a2 a2 c3 a2 $top:2 g2:2 | }
```

`($top)`のように引数を決めると、使う所ごとに一部を変えられます。`$riff(e3)`では、`$top`がE3になります。

| `=`の右 | 入れるもの |
|---|---|
| `{ … }` | ノート |
| `drums { … }` | ドラム |
| `chords { … }` | コード進行 |
| `lyrics { … }` | 歌詞 |
| `effects { … }` | エフェクトの並び |
| `curve { … }` | 値の動き |
| `SoraotoSynth.ep_keys { … }` | パラメータを決めた音源やエフェクト |
| `-6db`、`1/8` | 値や計算 |

変数の中には、変数の外の`@`、`!`、オクターブが伝わりません。中で決めます。

## 演奏を写す {#copy}

| 書き方 | 意味 |
|---|---|
| `Lead = Verse.Lead` | 別のセクションの演奏を写す |
| `Double = Lead |> Transpose(12st)` | 同じセクションの演奏を写し、1オクターブ上げる |
| `chords = Verse.chords` | 別のセクションのコード進行を写す |

## Macro {#macro}

`|>`は、左の演奏を右のMacroに渡します。続けて書くと、左から順に掛かります。

- `{ … }`の後ろ: その演奏に掛けます。
- トラックの`apply:`: そのトラックの全部の演奏に掛けます。

上の「Push」のように`macro`で名前を付けると、いくつかの処理を1つにまとめられます。ノートを1つずつ変えるMacroの書き方は、[Macroを作る](make-macro.md)にあります。用意してあるものは、[標準のMacro](standard-macros.md)にあります。

## 決まりのすべて {#reference}

- [letと断片](lang-let.md)
- [パートの構成](lang-parts.md)
- [macroの定義](lang-macro.md)
