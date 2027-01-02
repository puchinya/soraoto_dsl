# 最初の曲 2: ベースとコードを入れる

コードを4つ選び、そこからピアノの伴奏とベースを自動で作ります。

## コードを入れる {#chords}

![コードの編集欄に、C、G、Am、Fを入れたところ](../figures/ja/chords.webp)

1. セクションの画面で、「A」の行、**コード**の列にある＋を押します。
2. 下の編集欄で1小節目を押し、**キーのコード**から「C」を押します。
3. 同じように、2小節目に「G」、3小節目に「Am」、4小節目に「F」を入れます。
4. 5小節目を押し、**前の4小節をループ**を押します。

コードを押すと音が鳴りますが、まだ曲には入っていません。次の手順で、コードから伴奏を作ります。

## コードからピアノを作る {#piano}

![伴奏の種類に「ピアノ(伸ばす)」を選んだところ](../figures/ja/from-chords.webp)

1. 「A」の行、「Keys」の列にある＋を押します。
2. メニューから**コードから作る…**を選びます。
3. **ピアノ(伸ばす)**のカードを押します。最初の4小節が鳴ります。
4. **伴奏を作る**を押します。

「A」の「Keys」に、ピアノの和音が入ります。

## ベースのトラックを足す {#bass}

1. セクションの画面の左上にある :icon-add: **トラックを追加**を押します。
2. **名前**を「Bass」にし、**ベース**から「round bass」を選んで、**追加する**を押します。
3. 「A」の行、「Bass」の列にある＋を押します。
4. **コードから作る…**を選び、**ベース(伸ばす)**のカードを押して、**伴奏を作る**を押します。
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
