# Chorus

少しずつ揺れる音を重ねて、1つの音を厚く広く聞かせるエフェクトです。

![Chorusのカード](../figures/ja/device-chorus.webp)

## 使い所 {#use}

- エレピや澄んだギターを広げる: 既定の値から始め、`mix`で量を決めます。
- 弦やパッドを大勢の演奏にする: `voices`を4にし、`depth`を0.3にします。
- ベースに掛ける: `low_cut`を250 Hzにすると、低音が揺れずに残ります。
- ピッチを揺らす: `voices`を1、`mix`を1、`width`を0にし、`rate`を5 Hz前後にします。

```soraoto example=chorus
title: "Chorusの例"
tempo: 84

track Keys {
  sound: SoraotoSynth.ep_keys
  effects { Chorus { rate: 0.7hz  depth: 0.25  delay: 10ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Fmaj7 | Em7 | Dm7 | Cmaj7 | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

ピッチが濁って聞こえるときは、`depth`か`rate`を下げます。揺れは曲の位置で決まるので、どこから再生しても同じように聞こえます。

## プリセット {#presets}

::presets Chorus *

## パラメータ {#controls}

::parameters Chorus *
