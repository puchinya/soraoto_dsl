# NoiseGate

決めた音量より小さい音を下げるエフェクトです。音の合間のノイズを消したり、ドラムの余韻を短く切ったりします。

![NoiseGateのカード](../figures/ja/device-noise-gate.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 録音した歌の、合間の息や部屋の音を下げる | `threshold: -42db`、`reduction: -12db`、`hold: 150ms`、`release: 250ms` |
| 歪んだギターのノイズを消す | `threshold: -48db`、`hold: 80ms`、`release: 150ms` |
| ドラムを短く切る | `threshold: -28db`、`attack: 0.5ms`、`hold: 40ms`、`release: 50ms` |

1. `threshold`を、ノイズが消えるまで上げます。
2. 音の終わりが切れるときは、`threshold`を下げるか、`release`を長くします。
3. ゲートが細かく開閉するときは、`hold`か`hysteresis`を上げます。

歪みやコンプレッサーは、ノイズも大きくします。ゲートは、その前に置きます。

```soraoto example=noise-gate
title: "NoiseGateの例"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { NoiseGate { threshold: -28db  attack: 0.5ms  hold: 40ms  release: 50ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... | } } }
```

## プリセット {#presets}

::presets NoiseGate *

## パラメータ {#controls}

::parameters NoiseGate *
