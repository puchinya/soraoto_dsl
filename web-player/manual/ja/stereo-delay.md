# StereoDelay

左右に跳ねる、広がりのあるこだまです。くり返しの低音と高音を削ることもできます。

![StereoDelayのカード](../figures/ja/device-stereo-delay.webp)

## 使い所 {#use}

- 左右に跳ねさせる: `ping_pong`をオンにします。
- 奥に置く: `feedback_low_pass`を3000〜6000 Hzにすると、元の音のじゃまをしません。
- 横に広げる: `ping_pong`をオフのままにし、`left`と`right`を少し違う長さにします。

```soraoto example=stereo-delay
title: "StereoDelayの例"
tempo: 100

track Lead { sound: SoraotoSynth.soft_lead  gain: -8db  send { Echo: -12db } }
bus Echo { effects { StereoDelay { time: 1/8d  ping_pong: true  mix: 1.0  feedback_high_pass: 300hz  feedback_low_pass: 5khz } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 { Lead { @4 e5 g5 a5:2 | g5:3 _ | d5 e5 g5:2 | e5:3 _ | } }
```

## パラメータ {#controls}

::parameters StereoDelay *
