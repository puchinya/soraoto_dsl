# 音源とエフェクトの指定

音源とエフェクトは、同じ形で書きます。名前、プリセット、パラメータの順です。

```syntax
名前
名前.プリセット
名前 { パラメータ: 値 … }
名前.プリセット { パラメータ: 値 … }
```

## 例 {#example}

```soraoto example=lang-devices
title: "音源とエフェクトの指定"
tempo: 118
key: D.minor

let bright = SoraotoSynth.pulse_lead { filter_cutoff: 6khz }
let space = effects { Delay { time: 1/8d  mix: 0.2 }  Reverb.room { mix: 0.15 } }

track Lead {
  sound: $bright
  gain: -10db
  effects { EQ { band1_enabled: true  band1_frequency: 200hz  band1_gain: -4db }  $space }
}
track Bass { sound: SoraotoSynth.synth_bass }
master { effects { Limiter } }

section A 4 {
  Lead { @8 loop { d5 a4 f5 d5 a5 f5 d5 a4 | } }
  Bass { @4 loop { d2 d2 a2 c3 | } }
}
```

聞こえ方: 明るいリードに、遅れて返る音と、小さな部屋の響きが付きます。

## 値の決まり方 {#values}

1. プラグインの、最初の値
2. プリセットの値。`.プリセット`を書いたとき
3. `{ }`に書いた値

後のものが、前のものを置き換えます。書いていないパラメータは、前の値のままです。

## 音源 {#sound}

`sound:`に書きます。標準の音源は、[SoraotoSynth](soraotosynth.md)と[SoraotoDrums](soraotodrums.md)です。`sound`のないトラックにノートを書くと、エラーになります。

## エフェクト {#effects}

`effects { }`の中に、間に何も入れずに並べます。書いた順に通ります。同じエフェクトを2回使えますが、[オートメーション](lang-automation.md#targets)では指せなくなります。

標準のエフェクトは、[エフェクトの章](channel-strip.md)にあるものです。

## パラメータと値 {#parameters}

パラメータの名前、範囲、選択肢は、[音源](soraotosynth-controls.md)と[エフェクト](eq.md)のそれぞれのページにあります。

| 値の種類 | 書き方 |
|---|---|
| 音量、周波数、時間 | `-4db`、`200hz`、`10ms` |
| 半音、セント | `12st`、`7cent` |
| 数、割合 | `0.2` |
| 入と切 | `true`、`false` |
| 選択肢 | `sine`のような名前。`"`は付けない |
| 計算した値 | `($level + 2db)`。`( )`で囲む |

`Delay`の`time`と`StereoDelay`の`time`、`left`、`right`には、`1/8d`のような音符の長さも書けます。曲のテンポで、時間に直します。

範囲を越えた値、知らない名前、単位の違う値は、エラーになります。

## 名前を付けて使い回す {#let}

| 書き方 | 使う場所 |
|---|---|
| `let bright = SoraotoSynth.… { … }` | `sound: $bright` |
| `let echo = Delay { … }` | `effects { $echo }` |
| `let space = effects { … }` | `effects { EQ  $space }` |

`let`で付けた名前に、`{ }`を続けて値を足すことはできません。

## ほかのプラグイン {#plugins}

追加したプラグインと、音源サーバーの音源は、[`import plugin`](lang-import.md#plugins)で名前を付けてから、同じ形で使います。

## 関連するページ {#related}

- [トラックとチャンネル](lang-channels.md): 書く場所
- [音色を選ぶ](sounds.md): 画面での選び方
