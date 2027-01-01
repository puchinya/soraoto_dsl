# Expander

決めた音量より小さい音を、さらに小さくするエフェクトです。ノイズゲートより自然で、音を急に切りません。

![Expanderのカード](../figures/ja/device-expander.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 歌やギターの、合間のノイズを控えめに下げる | `threshold: -45db`、`ratio: 1.7`、`knee: 12db`、`reduction: -12db` |
| ドラムの間の部屋鳴りを減らす | `threshold: -28db`、`ratio: 2.5`、`reduction: -20db`、`release: 120ms` |
| 平らなループに抑揚を付ける | `threshold: -15db`、`ratio: 1.5`、`knee: 12db`、`reduction: -10db` |

1. `threshold`を、下げたい音より少し上にします。
2. `ratio`で、どれだけ強く下げるかを決めます。
3. 下げすぎるときは`reduction`を0に近づけます。

```soraoto example=expander
title: "Expanderの例"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { Expander { threshold: -28db  ratio: 2.5  reduction: -20db  release: 120ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

完全に無音にしたいときは、[NoiseGate](noise-gate.md)を使います。

## プリセット {#presets}

::presets Expander *

## パラメータ {#controls}

::parameters Expander *
