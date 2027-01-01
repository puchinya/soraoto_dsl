# Bitcrusher

音の細かさをわざと落とし、古いサンプラーやゲーム機のような粗い音にするエフェクトです。

![Bitcrusherのカード](../figures/ja/device-bitcrusher.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 80年代のサンプラーのざらつき | `bits: 12`、`sample_rate: 26khz`、`drive: 3db` |
| ゲーム機のリードやベース | `bits: 6`、`sample_rate: 11khz` |
| フィルやブレイクを壊す | `bits: 3`、`sample_rate: 2500hz`、`output: -6db` |
| 原音に少し汚れを足す | `bits: 7`、`sample_rate: 9khz`、`mix: 0.35` |

1. `sample_rate`を下げ、金属的な響きの量を決めます。
2. `bits`を下げ、ざらつきの量を決めます。

```soraoto example=bitcrusher
title: "Bitcrusherの例"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { Bitcrusher { bits: 8  sample_rate: 11khz  drive: 3db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

`bits`を小さくすると、弱い音は消えます。弱い音も残したいときは、`drive`を上げるか、`mix`を下げます。

## プリセット {#presets}

::presets Bitcrusher *

## パラメータ {#controls}

::parameters Bitcrusher *
