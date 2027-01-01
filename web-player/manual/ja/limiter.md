# Limiter

決めた音量を超えないように、大きな山だけを抑えるエフェクトです。普通は、マスターの最後に置きます。

![Limiterのカード](../figures/ja/device-limiter.webp)

## 使い所 {#use}

- 音割れを防ぐ: 新しい曲のマスターには、`ceiling`が-1 dBのLimiterを置いておくと安心です。
- 曲を大きくする: `input_gain`を少しずつ上げます。3 dBを超えたら、音がつぶれていないか聴き比べます。

```soraoto example=limiter
title: "Limiterの例"
tempo: 120

track Drums { sound: SoraotoDrums.edm }
master { effects { Limiter { ceiling: -1db  input_gain: 2db } } }

section A 2 { Drums { @16 loop { Kick: x...x...x...x... |  Clap: ....x.......x... |  Hat: ..x...x...x...x. | } } }
```

音量の目安は、[曲全体の音量を整える](loudness.md)にあります。

## パラメータ {#controls}

::parameters Limiter *
