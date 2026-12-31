# Flanger

短く遅らせた音を重ね、ジェット機のようなうねりを作るエフェクトです。

![Flangerのカード](../figures/ja/device-flanger.webp)

## 使い所 {#use}

- ギターやパッドにうねりを付ける: 既定の値から始め、`mix`で量を決めます。
- ドラムのフィルを飛行機のように掃く: `rate`を0.1 Hz前後、`feedback`を0.75にします。
- 金属的に響かせる: `delay`を1 ms以下、`feedback`を0.85以上にします。
- 重さのない、うつろな音にする: `feedback`を−0.7にします。
- 曲に合わせて揺らす: `cycle: 1/1`のように、1周の長さを音符で書きます。

```soraoto example=flanger
title: "Flangerの例"
tempo: 96

track Guitar {
  sound: SoraotoSynth.clean_guitar
  effects { Flanger { rate: 0.25hz  depth: 0.8  feedback: 0.6 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Guitar = chords |> PianoVoicing(range: c3..c5)
}
```

`feedback`を上げると、特定の高さが鳴り始めます。音程が気になるときは下げます。揺れは曲の位置で決まるので、どこから再生しても同じように聞こえます。

## プリセット {#presets}

::presets Flanger *

## パラメータ {#controls}

::parameters Flanger *
