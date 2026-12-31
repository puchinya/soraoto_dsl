# Phaser

音の中を、柔らかなうねりが行き来するエフェクトです。フランジャーより丸く聞こえます。

![Phaserのカード](../figures/ja/device-phaser.webp)

## 使い所 {#use}

- エレピを70年代風にする: 既定の値から始めます。
- パッドをゆっくり深く動かす: `rate`を0.15 Hz、`stages`を8、`feedback`を0.6にします。
- 左右に広げる: `spread`を1にします。
- 曲に合わせて揺らす: `cycle: 1/1`のように、1周の長さを音符で書きます。

```soraoto example=phaser
title: "Phaserの例"
tempo: 84

track Keys {
  sound: SoraotoSynth.ep_keys
  effects { Phaser { rate: 0.5hz  depth: 0.6  stages: 4 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

`stages`は2つでうねりの谷が1つ増えます。`mix`は0.5で最も深く、1にすると谷がなくなります。

## プリセット {#presets}

::presets Phaser *

## パラメータ {#controls}

::parameters Phaser *
