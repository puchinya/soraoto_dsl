# Enveloper

音の出だしと余韻を、別々に強めたり弱めたりするエフェクトです。音の大小によらず、どの音にも同じように効きます。

![Enveloperのカード](../figures/ja/device-enveloper.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| ドラムの打撃感を強める | `attack_gain: 7db`、`sustain_gain: -2db`、`output: -2db` |
| ドラムを短く乾いた音にする | `attack_gain: 2db`、`sustain_gain: -12db`、`sustain_time: 200ms` |
| ドラムの余韻と部屋鳴りを持ち上げる | `attack_gain: -2db`、`sustain_gain: 8db` |
| ピアノやプラックの出だしを丸くする | `attack_gain: -8db`、`attack_time: 40ms` |

```soraoto example=enveloper
title: "Enveloperの例"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { Enveloper { attack_gain: 7db  sustain_gain: -4db  output: -2db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

出だしを強めるとピークが上がります。大きくなりすぎるときは`output`を下げます。

## プリセット {#presets}

::presets Enveloper *

## パラメータ {#controls}

::parameters Enveloper *
