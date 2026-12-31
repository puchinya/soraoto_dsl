# macroの定義

`macro`は、演奏を受け取って、新しい演奏を返す処理を作ります。ソースを書き換えるマクロではなく、演奏を変える関数です。初めて作るときは、[Macroを作る](make-macro.md)から読んでください。

```syntax
macro 名前($input: Notes, $引数: 型 = 既定値) -> Notes {
  let 名前 = 式
  return 式
}
```

## 例 {#example}

```soraoto example=lang-macro
title: "macroの定義"
tempo: 120
key: E.minor

macro Lift($input: Notes, $by: Semitone = 12st, $from: Pitch = c4) -> Notes {
  let low = $input |> filter |$n| { $n.pitch < $from }
  let high = $input |> filter |$n| { $n.pitch >= $from }
  return $high |> Transpose($by) |> merge($low)
}

track Bass { sound: SoraotoSynth.picked_bass  gain: -6db }
track Lead { sound: SoraotoSynth.pulse_lead  gain: -14db  apply: Lift(from: b4) }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Bass { @8 loop { e2 e2 b2 e2 g2 e2 b2 d3 | } } |> Lift(by: 7st, from: b2)
  Lead { @4 loop { e4 g4 b4 g4 | } }
}
```

聞こえ方: ベースの高い音だけが、さらに完全5度(半音7つ)上がります。リードはB4だけが1オクターブ上がります。

## 決まり {#rules}

- 名前は、標準のMacroや組み込みの関数と違うものにします。
- 最初の引数が、受け取る演奏です。型は`Notes`か`Chords`にします。
- 2つ目からの引数は、型と既定値を省けます。既定値のない引数は、使うときに必ず渡します。既定値の中では、ほかの引数を使えません。
- 中に書けるのは、`let`と、最後の1つの`return`だけです。途中で終わらせることはできません。
- 中の`let`は、書いた行より後ろで使えます。引数は付けられません。
- ほかのMacroを使えます。自分自身は使えません。
- 返す型が`Notes`のMacroは、計算した値の並びを返せません。

Macroの外にあるもので使えるのは、曲の一番外側の`let`と、ほかの`macro`だけです。

## 掛ける場所 {#places}

| 場所 | 掛かる範囲 |
|---|---|
| `Lead { … } |> Lift()` | そのクリップの、全部の声部 |
| `Double = Lead |> Lift()` | 写した演奏。元のクリップに掛けたMacroの後に掛かる |
| `Keys = chords |> Stabs()` | セクションのコード進行。`Chords`を受け取るMacroを使う |
| `let x = { … } |> Lift()` | その断片 |
| `track`と`group`の`apply: Lift()` | 中のトラックの、全部のクリップ |

`|>`を続けて書くと、左から順に掛かります。`$input`に当たる演奏は`|>`の左から入るので、`( )`には2つ目の引数から書きます。

## 掛かる順番 {#order}

1. くり返しと断片を、実際のノートに並べます。
2. アレンジの`Chorus(key: +2)`で、ピッチを動かします。
3. `!mf`や`>`から、ベロシティと長さを決めます。
4. クリップの`|>`を、左から掛けます。
5. トラックの`apply:`、次にグループの`apply:`を掛けます。
6. ドラムの`r`と`f`、ノートの`grace`を、実際の音に分けます。
7. `humanize { }`を掛けます。

このため、Macroの中の`$n.velocity`は、記号を反映した後のベロシティです。ドラムの`r`は、まだ1つの音です。

## セクションの前と後 {#edges}

- 曲の始まりより前に動いた音は、曲の始まりから鳴ります。
- セクションの終わりか、その後に動いた音は、鳴りません。
- セクションの終わりをまたぐ音は、終わりで切れます。

## 結果はいつも同じ {#same}

Macroは、鳴らす前に計算します。同じ曲なら、再生でも書き出しでも、いつも同じ演奏になります。今の時刻を調べたり、通信したりはできません。

1つのMacroが作れるのは100万個、曲全体では1000万個までです。

## ほかの曲でも使う {#share}

[共有モジュール](modules.md)に移すと、ほかの曲でも使えます。

## 関連するページ {#related}

- [Streamの演算](lang-streams.md): `filter`や`merge`
- [型と単位](lang-types.md): 引数に使える型
- [標準のMacro](standard-macros.md): 用意してある12種類
