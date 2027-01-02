# 最初の曲 2: ベースとコードを入れる

コードを4つ選び、そこからピアノの伴奏とベースを自動で作ります。

## コードを入れる {#chords}

![コードの編集欄に、C、G、Am、Fを入れたところ](../figures/ja/chords.webp)

1. セクションの画面で、「A」の行、**コード**の列にある＋を押します。
2. 下の編集欄で1小節目を押し、**キーのコード**から「C」を押します。
3. 同じように、2小節目に「G」、3小節目に「Am」、4小節目に「F」を入れます。
4. 5小節目を押し、**前の4小節をループ**を押します。

コードだけでは音は鳴りません。次の手順で、コードから音を作ります。

## コードからピアノを作る {#piano}

![クリップの編集欄にある「コードから作る」](../figures/ja/from-chords.webp)

1. 「A」の行、「Keys」の列にある＋を押します。
2. 編集欄の上で :icon-clip: **クリップ**を押します。
3. **コードから作る**から「PianoVoicing」を選びます。

「A」の「Keys」に、ピアノの和音が入ります。

## ベースのトラックを足す {#bass}

1. セクションの画面の左上にある :icon-add: **トラックを追加**を押します。
2. **名前**を「Bass」にし、**ベース**から「round bass」を選んで、**追加する**を押します。
3. 「A」の行、「Bass」の列にある＋を押します。
4. :icon-clip: **クリップ**の**コードから作る**から「BassRoot」を選びます。
5. :icon-play: **再生**を押して聴きます。

> [!TIP]
> 後からコードを変えると、ピアノとベースも一緒に変わります。

## ここまでの曲 {#so-far}

うまくいかないときは、次の曲を開いて続きから進められます。今の曲は、そのまま残ります。

```soraoto example=first-chords
title: "最初の曲"
tempo: 100
meter: 4/4
key: C.major

track Keys { sound: SoraotoSynth.concert_grand }
track Drums { sound: SoraotoDrums.pop }
track Bass { sound: SoraotoSynth.round_bass }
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
}
```

次は、[メロディを書く](first-melody.md)に進みます。
