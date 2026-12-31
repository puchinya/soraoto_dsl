# Stream operators

Steps that change a stream of notes or chords. Write them inside a macro, after a `|>`.

```syntax
stream |> operator(argument) |$name, $name| { expression }
```

Between `| |`, name what the operator takes out. Inside `{ }`, write one expression. To name a value on the way, write `let` lines first and give the result with `return`.

```macro
return $input |> map |$n, $i| {
  let level = 0.4 + $i % 4 * 0.1
  return $n with { velocity: $level }
}
```

A stream is always in the order of time. When an operator changes the starts, the stream is put in order again.

## List {#list}

| Operator | What it does |
|---|---|
| [`map`](lang-streams.md#map) | Changes each one |
| [`filter`](lang-streams.md#filter) | Keeps only those that fit a condition |
| [`flat_map`](lang-streams.md#flat-map) | Makes any number from each one |
| [`enumerate`](lang-streams.md#enumerate) | Adds numbers |
| [`take`, `drop`](lang-streams.md#take) | Keeps or removes the first ones |
| [`merge`](lang-streams.md#merge) | Lays two streams over each other |
| [`shift`](lang-streams.md#shift) | Moves everything earlier or later |
| [`window`](lang-streams.md#window) | Divides into groups by number or length |
| [`group_by_time`](lang-streams.md#group-by-time) | Puts those that start together into a group |
| [`fold`](lang-streams.md#fold) | Makes one value from everything |
| [`scan`](lang-streams.md#scan) | Makes a stream of the values that `fold` has on its way |
| [`sort_within_time`](lang-streams.md#sort-within-time) | Orders those that start together |

## Example {#example}

```soraoto example=lang-streams
title: "Stream operators"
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

What you hear: the notes of each chord follow each other quickly, from the lowest up.

## `map` {#map}

```macro
return $input |> map |$n, $i| { $n with { pitch: $n.pitch + 12st } }
```

It passes each one to the `{ }` and puts the result in its place. Their number stays the same. `$i` counts from 0, and you may leave it out.

## `filter` {#filter}

```macro
return $input |> filter |$n, $i| { $n.velocity > 0.3 }
```

It keeps only those for which the `{ }` is `true`.

## `flat_map` {#flat-map}

```macro
return $input |> flat_map |$n, $i| { [$n, $n with { pitch: $n.pitch - 12st }] }
```

It joins the contents of all lists that the `{ }` returns. With `[]`, the note is gone.

## `enumerate` {#enumerate}

```macro
return $input |> enumerate |> filter |$pair| { $pair[0] % 2 == 0 } |> map |$pair| { $pair[1] }
```

It makes pairs of a number and the content. `$pair[0]` is the number, from 0, and `$pair[1]` the content. At the end, take the content out again.

## `take`, `drop` {#take}

```macro
return $input |> drop(1) |> take(4)
```

`take(4)` keeps only the first 4. `drop(1)` removes the first one. The argument `count` is a whole number from 0.

## `merge` {#merge}

```macro
let low = $input |> filter |$n| { $n.pitch < c4 }
let high = $input |> filter |$n| { $n.pitch >= c4 }
return $low |> Transpose(-12st) |> merge($high)
```

It lays the stream of the argument `other` over the first one, without changing any time.

> [!CAUTION]
> Two streams from the same notes, as in `$input |> merge($input |> Transpose(12st))`, are an error. To add copies, use `flat_map`.

## `shift` {#shift}

```macro
return $input |> shift(-10ms)
```

It moves all starts by the argument `by`: a length such as `1/16`, or a time such as `10ms`. A negative value makes them earlier.

## `window` {#window}

```macro
return $input |> window(count: 4) |> flat_map |$w| { $w.items |> take(3) }
```

It divides the stream into groups. For what a group has, see [Fields of a group](lang-events.md#window).

| Argument | What it does |
|---|---|
| `count` | How many go into a group. Not together with `time` |
| `time` | The length of a group, such as `1bar` |
| `step` | The number or length up to the next group. Without it, the same as `count` or `time`, so that groups do not overlap |
| `align` | With `time`: where the first group starts. Without it, `stream_start`, at the first note. `bar` starts at the beginning of the bar with the first note. `project` uses places at every `step` from the start of the song |
| `partial` | What to do with an incomplete group at the end. `keep` (without it) keeps the group, and `drop` leaves it out |

The next one makes only the notes at the start of a bar strong.

```macro
return $input |> window(time: 1bar, align: bar) |> flat_map |$w| {
  $w.items |> map |$n| { if $n.time == $w.start { $n with { velocity: 1 } } else { $n } }
}
```

## `group_by_time` {#group-by-time}

```macro
return $input |> group_by_time |> flat_map |$chord| { $chord.items |> take(1) }
```

It puts those that start together into one group. Use it to treat a chord as a whole.

## `fold` {#fold}

```macro
let count = $input |> fold(0) |$sum, $n, $i| { $sum + 1 }
return $input |> map |$n, $i| { $n with { velocity: lerp(0.3, 0.9, $i / $count) } }
```

It starts with the argument `start`, and hands what the `{ }` returns to the next one. It gives the last value, not a stream. The example counts the notes.

## `scan` {#scan}

```macro
let loud = $input |> scan(0) |$sum, $n, $i| { if $n.velocity > 0.6 { $sum + 1 } else { 0 } }
let longest = $loud |> fold(0) |$most, $count| { max($most, $count) }
return if $longest > 8 { $input |> Accent(every: 4) } else { $input }
```

It works like `fold`, but gives all values on the way as a stream. This is a stream of values, so a macro cannot return it as it is. The example counts strong notes in a row, and stresses every fourth note only when more than 8 follow each other.

## `sort_within_time` {#sort-within-time}

```macro
return $input |> sort_within_time |$n| { $n.pitch } |> group_by_time |> flat_map |$w| { $w.items |> take(1) }
```

It orders those that start together by the value of the `{ }`, the smallest first. The order of time stays. The example keeps only the lowest note of each chord.

## Mistakes {#mistakes}

| What is written | How to correct it |
|---|---|
| `$input |> map` | Say what to do: `map |$n| { … }` |
| `$input |> filter |$n| { $n }` | The `{ }` of `filter` returns `true` or `false` |
| `$input |> flat_map |$n| { $n }` | The `{ }` of `flat_map` returns a list such as `[$n]` |

## Related pages {#related}

- [Fields of notes and chords](lang-events.md): what can follow `$n.`
- [Standard macros](standard-macros.md): these can follow a `|>`, too
