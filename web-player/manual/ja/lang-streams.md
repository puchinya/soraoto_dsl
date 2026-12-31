# Streamの演算

ノートやコードの並び(Stream)を変える処理です。Macroの中で、`|>`の後ろに書きます。

```syntax
並び |> 演算(引数) |$名前, $名前| { 式 }
```

`| |`には、取り出したものに付ける名前を書きます。`{ }`には、1つの式を書きます。途中の値に名前を付けるときは、`let`を書いた後に、`return`で返します。

```macro
return $input |> map |$n, $i| {
  let level = 0.4 + $i % 4 * 0.1
  return $n with { velocity: $level }
}
```

並びは、いつも時刻の順です。演算が始まりを変えると、並べ直します。

## 一覧 {#list}

| 演算 | 働き |
|---|---|
| [`map`](lang-streams.md#map) | 1つずつ変える |
| [`filter`](lang-streams.md#filter) | 条件に合うものだけを残す |
| [`flat_map`](lang-streams.md#flat-map) | 1つから、いくつでも作る |
| [`enumerate`](lang-streams.md#enumerate) | 番号を付ける |
| [`take`、`drop`](lang-streams.md#take) | 初めのいくつかを残す、除く |
| [`merge`](lang-streams.md#merge) | 2つの並びを重ねる |
| [`shift`](lang-streams.md#shift) | 全体を前後に動かす |
| [`window`](lang-streams.md#window) | 個数か長さで、組に分ける |
| [`group_by_time`](lang-streams.md#group-by-time) | 同時に始まるものを、組にする |
| [`fold`](lang-streams.md#fold) | 全体から、1つの値を作る |
| [`scan`](lang-streams.md#scan) | `fold`の途中の値を、並びにする |
| [`sort_within_time`](lang-streams.md#sort-within-time) | 同時に始まるものの順番を決める |

## 例 {#example}

```soraoto example=lang-streams
title: "Streamの演算"
tempo: 88
key: F.major

macro Roll($input: Notes, $step: BeatDuration = 1/64) -> Notes {
  return $input |> group_by_time |> flat_map |$chord| {
    $chord.items |> sort_within_time |$n| { $n.pitch } |> enumerate |> map |$pair| {
      $pair[1] with { time: $pair[1].time + $step * $pair[0] }
    }
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  Keys { @2 [f3 a3 c4 e4] [d3 a3 c4 f4] | [bb2 f3 a3 d4] [c3 g3 bb3 e4] | %*2 | } |> Roll()
}
```

聞こえ方: 和音が、低い音から順に、ほどけるように鳴ります。

## `map` {#map}

```macro
return $input |> map |$n, $i| { $n with { pitch: $n.pitch + 12st } }
```

1つずつ`{ }`に渡し、返ったものに置き換えます。数は変わりません。`$i`は0から始まる番号で、使わなければ省けます。

## `filter` {#filter}

```macro
return $input |> filter |$n, $i| { $n.velocity > 0.3 }
```

`{ }`が`true`になったものだけを残します。

## `flat_map` {#flat-map}

```macro
return $input |> flat_map |$n, $i| { [$n, $n with { pitch: $n.pitch - 12st }] }
```

`{ }`が返した並びの中身を、すべてつなげます。`[]`を返すと、消えます。

## `enumerate` {#enumerate}

```macro
return $input |> enumerate |> filter |$pair| { $pair[0] % 2 == 0 } |> map |$pair| { $pair[1] }
```

番号と中身の組にします。`$pair[0]`が0から始まる番号、`$pair[1]`が中身です。最後に、中身だけに戻します。

## `take`、`drop` {#take}

```macro
return $input |> drop(1) |> take(4)
```

`take(4)`は、初めの4つだけを残します。`drop(1)`は、初めの1つを除きます。引数は`count`で、0以上の整数です。

## `merge` {#merge}

```macro
let low = $input |> filter |$n| { $n.pitch < c4 }
let high = $input |> filter |$n| { $n.pitch >= c4 }
return $low |> Transpose(-12st) |> merge($high)
```

引数`other`の並びを、時刻を変えずに重ねます。

> [!CAUTION]
> `$input |> merge($input |> Transpose(12st))`のように、同じノートから作った2つを重ねると、エラーになります。写しを加えるには、`flat_map`を使います。

## `shift` {#shift}

```macro
return $input |> shift(-10ms)
```

全部の始まりを、引数`by`だけ動かします。`1/16`のような長さか、`10ms`のような時間を書きます。負の値では、早くなります。

## `window` {#window}

```macro
return $input |> window(count: 4) |> flat_map |$w| { $w.items |> take(3) }
```

並びを、組に分けます。組の項目は、[組の項目](lang-events.md#window)にあります。

| 引数 | 働き |
|---|---|
| `count` | 1つの組に入れる個数。`time`とは一緒に使えない |
| `time` | 1つの組の長さ。`1bar`など |
| `step` | 次の組までの個数か長さ。書かないと、`count`か`time`と同じで、組は重ならない |
| `align` | `time`のときの、最初の組の始まり。書かないと`stream_start`で、最初の音から始まる。`bar`では、最初の音がある小節の頭から始まる。`project`では、曲の始まりから`step`ごとの場所に合わせる |
| `partial` | 端の、足りない組の扱い。`keep`(書かないとき)は残し、`drop`は捨てる |

次は、小節の頭にある音だけを強くします。

```macro
return $input |> window(time: 1bar, align: bar) |> flat_map |$w| {
  $w.items |> map |$n| { if $n.time == $w.start { $n with { velocity: 1 } } else { $n } }
}
```

## `group_by_time` {#group-by-time}

```macro
return $input |> group_by_time |> flat_map |$chord| { $chord.items |> take(1) }
```

同時に始まるものを、1つの組にします。和音をまとめて扱うときに使います。

## `fold` {#fold}

```macro
let count = $input |> fold(0) |$sum, $n, $i| { $sum + 1 }
return $input |> map |$n, $i| { $n with { velocity: lerp(0.3, 0.9, $i / $count) } }
```

引数`start`の値から始め、`{ }`が返した値を次へ渡します。並びではなく、最後の値を返します。例では、ノートの数を数えています。

## `scan` {#scan}

```macro
let loud = $input |> scan(0) |$sum, $n, $i| { if $n.velocity > 0.6 { $sum + 1 } else { 0 } }
let longest = $loud |> fold(0) |$most, $count| { max($most, $count) }
return if $longest > 8 { $input |> Accent(every: 4) } else { $input }
```

`fold`と同じように計算し、途中の値を、全部並べて返します。値の並びなので、Macroの結果としてそのまま返すことはできません。例では、強い音が続いた数を数え、8つを超えて続くときだけ、4つごとに強くします。

## `sort_within_time` {#sort-within-time}

```macro
return $input |> sort_within_time |$n| { $n.pitch } |> group_by_time |> flat_map |$w| { $w.items |> take(1) }
```

同時に始まるものを、`{ }`の値が小さい順に並べます。時刻の順は変えません。例では、和音の一番低い音だけを残しています。

## エラーになる場合 {#mistakes}

| 書いたもの | 直し方 |
|---|---|
| `$input |> map` | `map |$n| { … }`のように、処理を書く |
| `$input |> filter |$n| { $n }` | `filter`の`{ }`は、`true`か`false`を返す |
| `$input |> flat_map |$n| { $n }` | `flat_map`の`{ }`は、`[$n]`のように並びを返す |

## 関連するページ {#related}

- [ノートとコードの項目](lang-events.md): `$n.`の後に書けるもの
- [標準のMacro](standard-macros.md): 同じように`|>`の後ろに書ける
