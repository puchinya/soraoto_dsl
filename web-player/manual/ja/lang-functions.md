# 組み込みの関数

式の中で、いつでも使える関数です。名前に`$`を付けずに、`clamp($x, 0, 1)`のように呼びます。

引数は、順番か、`lerp(a: 0, b: 1, t: 0.5)`のように名前で渡します。

## 例 {#example}

```soraoto example=lang-functions
title: "組み込みの関数"
tempo: 112
key: D.minor

macro Swell($input: Notes, $seed: Int) -> Notes {
  let count = $input |> fold(0) |$sum, $n| { $sum + 1 }
  return $input |> map |$n, $i| {
    let level = lerp(0.2, 0.9, ease_in($i / $count))
    return $n with { velocity: clamp($level + rand_range($seed, $n.id, -0.05, 0.05), 0, 1) }
  }
}

track Pluck { sound: SoraotoSynth.soft_pluck  gain: -4db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Pluck { @8 loop { d4 f a d5 a4 f a f | } } |> Swell(seed: 7)
}
```

聞こえ方: 4小節をかけて、ゆっくり、後になるほど大きく強くなります。1音ごとのベロシティは、少しだけばらつきます。

## 数 {#numbers}

| 関数 | 結果 |
|---|---|
| `abs(x)` | 符号を取った値。`abs(-3st)`は`3st` |
| `min(a, b)` | 小さいほう |
| `max(a, b)` | 大きいほう |
| `clamp(x, lo, hi)` | `lo`から`hi`までに収めた`x` |
| `lerp(a, b, t)` | `a`から`b`まで、割合`t`だけ進んだ値。`t`は0〜1 |
| `float(x)` | 小数にした値 |
| `int(x, rounding)` | 整数にした値 |

`min`、`max`、`clamp`、`lerp`では、同じ種類の値をそろえます。ピッチや`-6db`のような単位のある値も使えます。

`int`の`rounding`には、小数の扱い方を書きます。`x`がちょうど整数のときだけ省けます。

| `rounding` | 扱い |
|---|---|
| `floor` | 小さいほうの整数 |
| `ceil` | 大きいほうの整数 |
| `round` | 近いほうの整数。ちょうど中間なら偶数 |
| `trunc` | 小数を切り捨てる |

## カーブ {#curves}

どれも、0〜1の`t`を渡すと、0〜1の値を返します。

| 関数 | カーブ |
|---|---|
| `linear(t)` | まっすぐ |
| `ease_in(t)` | ゆっくり始まる |
| `ease_out(t)` | ゆっくり終わる |
| `ease_in_out(t)` | ゆっくり始まり、ゆっくり終わる |
| `step(t)` | 1になるまで0 |

[オートメーション](dsl-mix.md#automation)に書く`ease_in`などと、同じカーブです。

## 決まったばらつき {#random}

| 関数 | 結果 |
|---|---|
| `rand(seed, key)` | 0以上1未満の数 |
| `rand_range(seed, key, min, max)` | `min`から`max`までの値 |
| `rand_bool(seed, key, probability)` | 割合`probability`(0〜1)で`true` |

結果は、`seed`と`key`だけで決まります。何度再生しても、書き出しても、同じ演奏になります。

- `seed`は整数です。変えると、別のばらつきになります。
- `key`は、1つずつを見分けるための値です。ノートごとに変えるには、`$n.id`を渡します。文字列、整数と、それらの並びも使えます。
- 1つのノートでいくつかのばらつきを使うときは、`[$n.id, "time"]`と`[$n.id, "level"]`のように、`key`を変えます。同じ`key`では、同じ値になります。

## コード {#chords}

`ctx`には、コードの並びの1つか、その`chord`を渡します。

| 関数 | 結果 |
|---|---|
| `root(ctx)` | ルート |
| `bass(ctx)` | 一番低い音。`G/B`ならB |
| `third(ctx)`、`fifth(ctx)` | 3度、5度 |
| `seventh(ctx)`、`ninth(ctx)` | 7度、9度 |
| `tone(ctx, n)` | コードの`n`番目の音。1から数える |
| `degree(ctx, n)` | 曲のキーの`n`番目の音。1から数える。曲に`key`が要る |

結果は、オクターブのない音です。`root($c) == degree($c, 5)`のように、比べるために使います。コードにない音を求めると、エラーになります。

## ボイシング {#voicings}

| 関数 | 結果 |
|---|---|
| `close(from)` | `from`から上に、狭く並べる |
| `open(from)` | 下から2番目の音を1オクターブ上げ、広く並べる |

`voicing: close(e3)`のように、[コードに合わせて弾く](dsl-chords.md#follow)ときに使います。

## 関連するページ {#related}

- [式と演算子](lang-expressions.md): 計算と条件
- [Streamの演算](lang-streams.md): `fold`や`map`
