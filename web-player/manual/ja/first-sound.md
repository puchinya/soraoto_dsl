# 最初の曲 4: 音を整える

音量のバランスを取り、響きを付けて、曲らしく仕上げます。

## 音量のバランスを取る {#volume}

![トラックの下にある音量のノブと数値](../figures/ja/volume.webp)

1. :icon-play: **再生**を押し、鳴らしたまま調整します。
2. 表の左下にある**ボリューム**を押して開きます。
3. それぞれのトラックの下にあるスライダーを左右に動かします。数値を押して、dBで入力することもできます。
4. まずは、「Keys」を-6、「Bass」を-3、「Lead」を-4にしてみます。

主役にしたい音を決めて、ほかを下げると、まとまりやすくなります。1つの音だけを確かめたいときは**S**を押します。

## メロディに響きを付ける {#reverb}

![全体のルーティングの表で、LeadをHallへつないだところ](../figures/ja/send.webp)

1. セクションの画面で「Lead」の列の名前を押します。
2. 編集欄の上で :icon-route: **ルーティング**を押します。
3. **全体のルーティング**の表で、「Lead」の行、「Hall」の列にある＋を押します。
4. ＋が数値に変わります。小さくすると響きが減り、大きくすると増えます。

「Hall」は、新しい曲に初めから入っているバスで、ホールの響きを作ります。

## 音色を変える {#preset}

1. 「Keys」の列の名前を押し、編集欄の上で :icon-sound: **音源とエフェクト**を押します。
2. 音源の名前の隣にある一覧から、別のプリセットを選びます。鳴らしたまま選ぶと、違いがすぐ分かります。

> [!CAUTION]
> 右下の**ピーク**が0 dBを超えると、音が割れることがあります。超えたら、音の大きいトラックを下げてください。

## ここまでの曲 {#so-far}

手順どおりに進めた曲は、次のようになります。

```soraoto example=first-song
title: "最初の曲"
tempo: 100
meter: 4/4
key: C.major

track Keys { sound: SoraotoSynth.concert_grand  gain: -6db }
track Drums { sound: SoraotoDrums.pop }
track Bass { sound: SoraotoSynth.round_bass  gain: -3db }
track Lead { sound: SoraotoSynth.soft_lead  gain: -4db  send { Hall: -12db } }
bus Hall { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 8 {
  chords { C | G | Am | F | C | G | Am | F | }
  Drums {
    @16
    loop {
      Kick:  x.......x....... |
      Snare: ....x.......x... |
      Hat:   x.x.x.x.x.x.x.x. |
    }
  }
  Keys = chords |> PianoVoicing(range: c3..c5)
  Bass = chords |> BassRoot(octave: 2)
  Lead {
    @2
    loop { e4 g4 | d4 g4 | c4 e4 | f4 a4 | }
  }
}
```

次は、[WAVファイルにする](first-export.md)に進みます。
