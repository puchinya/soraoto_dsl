# 名前の範囲

同じ名前をどこまで使えるかと、書いた名前が何を指すかの決まりです。

## 例 {#example}

```soraoto example=lang-names
title: "名前の範囲"
tempo: 110
key: C.major

let low = c3
let line = { @8 $low $low g3 $low e3 $low g3 $low | }

track Bass { sound: SoraotoSynth.synth_bass }

section A 2 {
  Bass { loop { $line } }
}
section B 2 {
  let line = { @4 $low e3 g3 e3 | }
  Bass { loop { $line } }
}
arrangement { A B }
```

聞こえ方: Aでは8分音符、Bでは4分音符で動きます。Bの中では、Bの中に書いた`$line`が使われます。

## `$`の付く名前と付かない名前 {#dollar}

| 書き方 | 指すもの |
|---|---|
| `$名前` | `let`、引数、`|$n|`のような受け取った値 |
| `名前` | トラック、バス、セクション、音源、エフェクト、Macro、関数、選択肢 |

この2つは別々なので、`track low`と`let low`は一緒に使えます。

## `$名前`を探す順番 {#order}

内側から順に探し、最初に見つかったものを使います。

1. Macroやブロックの中の、引数と`let`
2. セクションの中の`let`
3. 曲の一番外側の`let`
4. [読み込んだモジュール](lang-import.md)の`let`

- 断片の中の`$名前`は、使う所ではなく、断片を書いた所から探します。
- `section Chorus = Verse { }`の中に、元のセクションと同じ名前の`let`を書くと、写した演奏にも新しい値を使います。

## `$`のない名前の種類 {#kinds}

`$`のない名前は、書く場所によって、探す種類が決まります。

| 場所 | 探すもの |
|---|---|
| セクションの中のパートの名前 | `track` |
| `名前.項目`(オートメーション) | `track`、`group`、`bus`、`instrument` |
| `sound:` | 音源、`instrument` |
| `effects { }` | エフェクト |
| `send { }` | `bus` |
| `duck { }` | `track`、`instrument`、`track.レーン` |
| `arrangement { }`、`section B =` | `section` |
| `|>`の後ろ | Macro、Streamの演算 |

## 重なってはいけない名前 {#same}

- `track`、`group`、`bus`、`instrument`は、合わせて1つずつの名前にします。
- `section`どうし、`macro`どうしも、違う名前にします。
- 同じ範囲の`let`も、違う名前にします。
- `macro`には、標準のMacro、組み込みの関数、Streamの演算と同じ名前を付けられません。

## 関連するページ {#related}

- [letと断片](lang-let.md): 名前を付ける方法
- [記号、空白、名前](lang-lexical.md#names): 名前に使える文字
