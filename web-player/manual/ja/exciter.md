# Exciter

高音から新しい倍音を作って足し、こもった音をはっきりさせるエフェクトです。EQで高音を上げるのと違い、元から足りない高音も補えます。

![Exciterのカード](../figures/ja/device-exciter.webp)

## 使い所 {#use}

| 目的 | 始めの値 |
|---|---|
| 歌を前に出す | `frequency: 3khz`、`drive: 16db`、`harmonics: 0.15` |
| 空気感だけを足す | `mode: tape`、`frequency: 7500hz`、`harmonics: 0.12` |
| スネアやハイハットを鋭くする | `frequency: 3500hz`、`drive: 22db`、`harmonics: 0.22` |

1. `harmonics`を上げ、効き方が分かる量にします。
2. `frequency`で、どこから上に足すかを決めます。
3. `harmonics`を、掛けていないときと比べて少し良く聞こえるところまで戻します。

```soraoto example=exciter
title: "Exciterの例"
tempo: 92

track Guitar {
  sound: SoraotoSynth.acoustic_guitar
  effects { Exciter { frequency: 4khz  drive: 18db  harmonics: 0.2 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Guitar { @8 a2 e3 a3 c4 e4 c4 a3 e3 | f2 c3 f3 a3 c4 a3 f3 c3 | } }
```

掛けすぎると、耳が疲れる音になります。歌の「サ行」がきつくなったときは、後に[DeEsser](de-esser.md)を置きます。

## プリセット {#presets}

::presets Exciter *

## パラメータ {#controls}

::parameters Exciter *
