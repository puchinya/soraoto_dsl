# DeEsser

歌の「サ行」のような、鋭い高音だけを和らげるエフェクトです。きついハイハットにも使えます。

![DeEsserのカード](../figures/ja/device-de-esser.webp)

## 使い所 {#use}

1. `listen`をオンにし、鋭い音がいちばんよく聞こえるように`frequency`を合わせます。低い声は5〜7 kHz、高い声は7〜9 kHzが目安です。
2. `listen`をオフに戻します。
3. `threshold`を、「サ行」が和らぐまで下げます。
4. 舌足らずに聞こえるときは、`reduction`を0に近づけるか、`threshold`を上げます。

```soraoto example=de-esser
title: "DeEsserの例"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { DeEsser { frequency: 8khz  threshold: -30db  reduction: -6db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

普通は`range`を`split`のままにし、高音だけを下げます。コンプレッサーは「サ行」を目立たせるので、DeEsserはその後に置きます。

## プリセット {#presets}

::presets DeEsser *

## パラメータ {#controls}

::parameters DeEsser *
