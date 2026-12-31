# Macroで演奏を変える

Macroは、ノートを書き換えずに、ノリや演奏のしかたを変える処理です。ベロシティを変えたり、いつでも外したりできます。

## クリップに掛ける {#clip}

![掛けるMacroに、Swingを足したところ](../figures/ja/macro-stages.webp)

1. クリップを選び、:icon-clip: **クリップ**を開きます。
2. **掛けるMacro**の**Macroを足す**から選びます。
3. 出てきた項目の値を変えます。空の項目は、標準の値になります。

いくつか足すと、上から順に掛かります。:icon-trash: で外すと、元の音に戻ります。トラックのすべてのクリップに掛けるときは、**トラックの設定**のMacroに足します。

## 目的から選ぶ {#purpose}

| したいこと | Macro |
|---|---|
| 跳ねたリズムにする | Swing |
| 機械らしさを減らす | Humanize |
| ずれたノートを拍にそろえる | Quantize |
| 決めた数ごとに強く弾く | Accent |
| ピッチを動かす | Transpose |
| ギターをかき鳴らす | GuitarStrum |

全部のMacroの引数と例は、[標準のMacro](standard-macros.md)にあります。

## コードから演奏を作る {#chords}

ArpeggioやBassRootのように、コードから音を作るMacroもあります。[コードから音を作る](chords.md#make)を見てください。

次の曲は、コードからギターのストロークと、跳ねたアルペジオを作っています。

```soraoto example=strum-and-arpeggio
title: "ストロークとアルペジオ"
tempo: 96
key: G.major

track Guitar { sound: SoraotoSynth.acoustic_guitar  performance: guitar  gain: -6db }
track Bell { sound: SoraotoSynth.kalimba  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { G | D | Em | C | }
  Guitar = chords |> GuitarVoicing(style: open) |> GuitarStrum(style: pop8)
  Bell = chords |> Arpeggio(rate: 1/8, order: up_down, octave: 5) |> Swing(amount: 0.4)
}
```

ギターの形で弾かせるには、**トラックの設定**の**楽器の種類**を「ギター」にします。

## 自作のMacroを使う {#own}

いくつかの処理をまとめて名前を付けたり、標準のMacroにない変え方を作ったりできます。

1. 中央の画面で :icon-definitions: **変数とMacro**を開きます。
2. **作る**から「Macro」を選び、名前を入れます。
3. 右に出た中身を書き換え、**反映**を押します。
4. クリップの**Macroを足す**から、作ったMacroを選びます。

中身の書き方は、[Macroを作る](make-macro.md)で、短い例から順に説明しています。

## 実際のノートにする {#write}

Macroの結果を1音ずつ直したいときは、:icon-clip: **クリップ**の**実際のノートに展開する**を押します。
