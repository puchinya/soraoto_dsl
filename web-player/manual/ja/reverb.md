# Reverb

部屋やホールの響きを付けるエフェクトです。

![Reverbのカード](../figures/ja/device-reverb.webp)

## 使い所 {#use}

バスに1つ置き、いくつかのトラックから送ると、同じ部屋で鳴っているようにまとまります。手順は[バスへ送って響きを分け合う](sends.md)にあります。

::presets Reverb *

```soraoto example=reverb
title: "Reverbの例"
tempo: 76

track Piano { sound: SoraotoSynth.concert_grand  gain: -8db  send { Hall: -10db } }
bus Hall { effects { Reverb.hall { mix: 1.0  predelay: 30ms } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 { Piano { @4 [c4 e g]:2 [b3 d4 g]:2 | [a3 c4 e]:4 | [f3 a c4]:2 [g3 b d4]:2 | [c4 e g]:4 | } }
```

- バスでは、`mix`を1にします。元の音は、送ったトラックから出ています。
- 濁るときは、`decay`を短くするか、低い音のトラックのセンドを減らします。
- 歌やリードが奥に引っ込むときは、`predelay`を長くします。

## パラメータ {#controls}

::parameters Reverb *
