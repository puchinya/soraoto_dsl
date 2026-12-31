# Distortion

音を歪ませるエフェクトです。軽く掛けると温かみと密度が増し、強く掛けると激しい音になります。

![Distortionのカード](../figures/ja/device-distortion.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 歌や鍵盤に温かみを加える | `mode: saturation`、`drive: 6db` |
| ギターやエレピを軽く歪ませる | `mode: overdrive`、`drive: 18db`、`low_cut: 120hz` |
| ベースを小さなスピーカーでも聞こえるようにする | `mode: saturation`、`drive: 24db`、`low_cut: 250hz`、`mix: 0.45` |
| ドラムを荒々しくする | `mode: hard_clip`、`drive: 20db`、`mix: 0.4` |

1. `drive`を、ほしい歪みになるまで上げます。
2. 音が大きくなった分を、`output`で下げます。
3. 高音が耳ざわりなら`tone`を下げ、低音が濁るなら`low_cut`を上げます。

```soraoto example=distortion
title: "Distortionの例"
tempo: 112

track Bass {
  sound: SoraotoSynth.finger_bass
  effects { Distortion { mode: saturation  drive: 24db  low_cut: 250hz  tone: 3500hz  mix: 0.45 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Bass { @8 e2 e2 _ e2 g2 e2 a2 b2 | e2 e2 _ e2 d3 b2 a2 g2 | } }
```

> [!TIP]
> 和音を強く歪ませると濁ります。根音と5度だけの和音にすると、はっきり聞こえます。

## プリセット {#presets}

::presets Distortion *

## パラメータ {#controls}

::parameters Distortion *
