# Delay

音をくり返す、基本のこだまです。左右の音は、それぞれの位置でくり返します。

![Delayのカード](../figures/ja/device-delay.webp)

## 使い所 {#use}

`time`を音符の長さで決めると、こだまが拍に合います。付点8分音符(`1/8d`)は、リードやギターの定番です。

```soraoto example=delay
title: "Delayの例"
tempo: 110

track Pluck { sound: SoraotoSynth.bright_pluck  effects { Delay { time: 1/8d  feedback: 0.4  mix: 0.25 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Pluck { @8 a4:2 c5:2 e5:2 d5:2 | c5:4 _:4 | } }
```

左右に広げたいときや、くり返しをこもらせたいときは、[StereoDelay](stereo-delay.md)を使います。

## パラメータ {#controls}

::parameters Delay *
