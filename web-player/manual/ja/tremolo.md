# Tremolo

音量を周期的に揺らすエフェクトです。左右を交互に揺らすと、音が左右に動くオートパンになります。

![Tremoloのカード](../figures/ja/device-tremolo.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| ギターアンプのトレモロ | `rate: 5.5hz`、`depth: 0.5` |
| 音を左右に動かす(オートパン) | `rate: 0.5hz`、`depth: 0.7`、`spread: 1` |
| 長い和音をリズムに刻む | `shape: square`、`cycle: 1/8`、`depth: 1` |

```soraoto example=tremolo
title: "Tremoloの例"
tempo: 84

track Keys {
  sound: SoraotoSynth.ep_keys
  effects { Tremolo { cycle: 1/4  depth: 0.6  spread: 1 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

`cycle`に音符の長さを書くと、曲のテンポに合います。`cycle`があるときは、`rate`を使いません。0に戻すと`rate`に戻ります。

## プリセット {#presets}

::presets Tremolo *

## パラメータ {#controls}

::parameters Tremolo *
