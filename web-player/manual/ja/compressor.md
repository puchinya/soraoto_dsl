# Compressor

大きい音を抑えて、音量の差を小さくするエフェクトです。音がそろい、密度が上がります。

![Compressorのカード](../figures/ja/device-compressor.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 歌やリードをそろえる | `ratio: 3`、`attack: 10ms`、`release: 100ms` |
| ベースを安定させる | `ratio: 4`、`attack: 20ms`、`release: 150ms` |
| ドラムの勢いを出す | `ratio: 4`、`attack: 30ms`、`release: 80ms` |
| 曲全体を軽くまとめる | `ratio: 2`、`attack: 30ms`、`release: 200ms` |

1. 上の値から始め、`threshold`を、大きい所だけが3〜6 dB下がるまで下げます。
2. 下がった分を、`makeup`で上げます。
3. 掛けない音と、同じ音量で比べます。

```soraoto example=compressor
title: "Compressorの例"
tempo: 104

track Bass {
  sound: SoraotoSynth.finger_bass
  effects { Compressor { threshold: -20db  ratio: 4  attack: 20ms  release: 150ms  makeup: 4db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Bass { @8 e2!0.9 e2!0.4 g2!0.7 a2 _ a2!0.5 b2 d3 | e2:2!f _ e3!p d3 b2 a2 g2 | } }
```

## パラメータ {#controls}

::parameters Compressor *

ほかの音に合わせて音量を下げるときは、[ダッキング](sends.md#ducking)を使います。
