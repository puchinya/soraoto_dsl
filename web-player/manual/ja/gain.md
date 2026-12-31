# Gain

音量だけを変えるエフェクトです。音色は変わりません。

![Gainのカード](../figures/ja/device-gain.webp)

## 使い所 {#use}

- エフェクトの前後で音量を決める: 歪みや圧縮に入る音量を整えます。
- フェーダーを残したまま、音量を動かす: オートメーションでフェードを書きます。

```soraoto example=gain
title: "Gainの例"
tempo: 90

track Pad { sound: SoraotoSynth.warm_pad  effects { Gain { gain: -6db } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Pad { @1 [c4 e g] | [a3 c4 e] | [f3 a c4] | [g3 b d4] | }
  Pad.effects.Gain.gain { -30db -> 0db ease_out }
}
```

トラック全体の音量は、[ミキサー](mix.md)のフェーダーで決めます。

## パラメータ {#controls}

::parameters Gain *
