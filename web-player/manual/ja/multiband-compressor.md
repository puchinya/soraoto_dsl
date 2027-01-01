# MultibandCompressor

低音、中音、高音を分けて、別々に圧縮するエフェクトです。キックが大きく鳴っても、シンバルや歌まで一緒に下がりません。

![MultibandCompressorのカード](../figures/ja/device-multiband-compressor.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 曲全体を軽くまとめる | 帯域ごとの`ratio`を1.5〜2、`knee: 10db` |
| 低音だけをそろえる | `low_ratio: 4`、`low_threshold: -28db`、`mid_ratio: 1`、`high_ratio: 1` |
| きつい高音だけを抑える | `high_ratio: 3`、`high_threshold: -32db`、`low_ratio: 1`、`mid_ratio: 1` |

1. `low_crossover`と`high_crossover`で、音を分ける境目を決めます。
2. 帯域ごとに`threshold`を下げ、ばらつきがそろうところで止めます。
3. 下がった分は、帯域ごとの`gain`で戻します。

```soraoto example=multiband-compressor
title: "MultibandCompressorの例"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
}
track Bass {
  sound: SoraotoSynth.finger_bass
}
master {
  effects {
    MultibandCompressor { low_threshold: -20db  low_ratio: 3  high_threshold: -28db  output: 1db }
    Limiter { ceiling: -1db }
  }
}

section A 2 {
  Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } }
  Bass { @8 loop { a1 a1 _ a1 c2 _ g1 g1 | } }
}
```

1つの楽器の音量をそろえるだけなら、[Compressor](compressor.md)のほうが簡単です。マスターでは、[Limiter](limiter.md)の前に置きます。

## プリセット {#presets}

::presets MultibandCompressor *

## パラメータ {#controls}

::parameters MultibandCompressor *
