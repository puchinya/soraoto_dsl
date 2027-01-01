# SoraotoDrums

キックやスネアなど、打楽器を受け持つ標準の音源です。録音ではなく、その場で計算した音なので、ピッチや長さを自由に変えられます。

![SoraotoDrumsのカード](../figures/ja/device-soraotodrums.webp)

## キットを選ぶ {#kits}

::presets SoraotoDrums *

```soraoto example=soraotodrums
title: "SoraotoDrumsの例"
tempo: 112
meter: 4/4

track Drums { sound: SoraotoDrums.pop { punch: 0.8  snare_tune: 2st } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Drums {
    @16
    Kick:  x...x...x...x... | %*3 |
    Snare: ....X.......X..g | %*2 | ....X...x.x.xXXX |
    Hat:   x.x.x.x.x.x.x.o. | %*3 |
    Crash: x............... | _ | _ | _ |
  }
}
```

ソースでの打ち込み方は、[ドラムの書き方](dsl-drums.md)にあります。

## 打楽器の仲間 {#families}

ピッチ、長さ、音量のパラメータは、次の仲間ごとに効きます。

| パラメータの頭 | 打楽器 |
|---|---|
| `kick_` | Kick |
| `snare_` | Snare、Rim、Clap |
| `hat_` | Hat、OpenHat、PedalHat |
| `tom_` | HighTom、MidTom、LowTom、FloorTom |
| `cymbal_` | Crash、Ride、RideBell、Splash、China |
| `perc_` | カウベル、シェイカー、コンガなど、そのほか全部 |

## マルチ出力 {#outputs}

仲間ごとの出力`kick`、`snare`、`hat`、`tom`、`cymbal`、`perc`があります。[行き先を選ぶ](sends.md#outputs)と、その仲間だけを別のバスで音作りできます。ソースでは[`outputs`](lang-routing.md#outputs)と書きます。

`room`、`drive`、`output_gain`は、出力ごとに掛かります。大きな音では、分けると音がわずかに変わります。

## 全体のパラメータ {#whole}

既定値は、プリセットを選ばないときの値です。

::parameters SoraotoDrums kit tone punch room humanize drive output_gain

## 打楽器ごとのパラメータ {#each}

::parameters SoraotoDrums kick_* snare_* hat_* tom_* cymbal_* perc_*

## 知っておくとよいこと {#notes}

- どの音も最後まで響きます。ノートの長さは関係ありません。
- 閉じたハイハットとペダルは、開いたハイハットの響きを止めます。
- 強い音は、大きいだけでなく明るくなります。ノリは、`humanize`より強弱で作るほうが自然です。
- 途中でキットを変えるには、トラックを2つに分けます。
- キックだけに処理を掛けたいときは、[出力を分けます](soraotodrums.md#outputs)。
