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
| `tones(ctx)` | コードの音の並び。1つずつに[項目](lang-events.md#tone)がある |

`tones`のほかの結果は、オクターブのない音です。`root($c) == degree($c, 5)`のように、比べるために使います。コードにない音を求めると、エラーになります。

## ピッチを選ぶ {#pitches}

`tone`には、`tones`の1つか、`root($c)`のようなオクターブのない音を渡します。

| 関数 | 結果 |
|---|---|
| `pitch_class(pitch)` | ピッチから、オクターブを除いた音 |
| `above(tone, pitch)` | `pitch`から上で、一番近い`tone`。`pitch`も含む |
| `below(tone, pitch)` | `pitch`から下で、一番近い`tone`。`pitch`も含む |
| `near(tone, pitch, range)` | `pitch`に一番近い`tone`。同じ近さなら低いほう |
| `stack(tones, from)` | 音の並びを、`from`から上へ順に積んだピッチの並び |

`near`の`range`には、`c3..c5`のような範囲を渡します。両端も含みます。範囲の中になければ`null`になります。範囲は省けます。

## ノートを作る {#notes}

| 関数 | 結果 |
|---|---|
| `note(pitch, time, duration, velocity, chord, string, fret)` | 新しいノート |
| `steps(start, end, by)` | `start`から`end`の前まで、`by`ごとの場所の並び |

`note`は、`map`か`flat_map`の中で返すと鳴ります。`velocity`から後は省けます。省いたときの`velocity`は0.8です。

- `chord`にコードを渡すと、後から[`chord`と`degree`](lang-events.md#note)で、どのコードの何度の音かを調べられます。
- `string`と`fret`は、ギターの弦とフレットです。両方書くか、両方省きます。

## ギターの押さえ方 {#fingerings}

| 関数 | 結果 |
|---|---|
| `fingerings(ctx, tuning, frets, span, open, gaps, bass)` | コードを鳴らせる押さえ方の並び |

| 引数 | 働き | 省いたとき |
|---|---|---|
| `tuning` | 開放弦のピッチ。1弦から順に、`[e4, b3, g3, d3, a2, e2]`のように書く | 省けない |
| `frets` | 使う一番高いフレット | `12` |
| `span` | 押さえるフレットの幅 | `4` |
| `open` | 開放弦を使う | `true` |
| `gaps` | 鳴る弦の間に、鳴らさない弦があってもよい | `true` |
| `bass` | 一番低い弦で、コードの一番低い音を鳴らすものだけにする | `false` |

候補は数百になることがあります。`min_by`で、弾きやすいものを1つ選びます。項目は、[押さえ方の項目](lang-events.md#shape)にあります。

## ボイシング {#voicings}

| 関数 | 結果 |
|---|---|
| `close(from)` | `from`から上に、狭く並べる |
| `open(from)` | 下から2番目の音を1オクターブ上げ、広く並べる |

`voicing: close(e3)`のように、[コードに合わせて弾く](dsl-chords.md#follow)ときに使います。

## 関連するページ {#related}

- [式と演算子](lang-expressions.md): 計算と条件
- [Streamの演算](lang-streams.md): `fold`や`map`
