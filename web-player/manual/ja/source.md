# ソースで書いてみる

Soraotoの曲は、Soraoto DSLという言語の文字でできています。画面の操作もソースを書き換えているので、好きなほうで編集できます。

## 例を開く {#example}

![ソース欄と、同じ内容の画面](../figures/ja/source.webp)

次の2小節の曲を開いてみましょう。今の曲は、そのまま残ります。

```soraoto example=first-beat
title: "最初のソース"
tempo: 100
meter: 4/4
key: C.major

track Drums { sound: SoraotoDrums.pop }
track Lead { sound: SoraotoSynth.soft_lead }

section A 2 {
  Drums {
    @16
    Kick:  x.......x....... | x.......x.x..... |
    Snare: ....x.......x... | ....x.......x... |
  }
  Lead {
    @8 e4 g4 a4 g4 _ e4 d4 c4 | @4 d4 e4 c4:2 |
  }
}
```

ソース欄ははじめは閉じています。見えないときは、上の帯の :icon-source: **ソース**を押します。

## トラックとセクション {#blocks}

`track`は楽器を、`section`は曲のひとまとまりを作ります。`section A 2`は、2小節のセクション「A」です。

```soraoto
track Lead { sound: SoraotoSynth.soft_lead }
```

`sound:`の後が音色です。`SoraotoSynth.ep_keys`に変えると、エレクトリックピアノになります。

## ノート {#notes}

```soraoto
@8 e4 g4 a4 g4 _ e4 d4 c4 | @4 d4 e4 c4:2 |
```

| 書き方 | 意味 |
|---|---|
| `e4` | 4オクターブ目のミ。`f#4`でシャープ、`eb4`でフラット |
| `_` | 休み |
| `~` | 前の音を延ばす |
| `@8` | ここから、1つを8分音符にする |
| `c4:2` | 2つ分の長さにする |
| `[c4 e4 g4]` | 和音 |

小節の終わりには縦の線を書きます。

## ドラム {#drums}

```soraoto
Kick:  x.......x....... | x.......x.x..... |
```

1文字が16分音符1つです。`x`は普通、`X`は強く、`g`は弱く、`.`は休みです。

## 間違えたとき {#mistakes}

エラーの所には赤い線が付き、画面の左下に**エラー1件**のように数が出ます。縦に持ったスマートフォンでは、ソースを閉じるか再生を押すと、上のバナーに出ます。そこを押すと一覧が出て、行を押すとその場所に移ります。エラーを直すまでは、直前の正しい内容が鳴ります。

> [!TIP]
> 画面で操作すると、ソースのどこが変わるかを見られます。書き方を覚える近道です。

書き方を順に覚えるには、Soraoto DSL入門の[曲の形を書く](dsl-song.md)から読みます。細かい決まりは、[Soraoto DSLリファレンス](lang-types.md)で調べられます。
