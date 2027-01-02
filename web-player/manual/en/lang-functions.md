# Built-in functions

Functions that every expression can use. Call them without a `$`, as in `clamp($x, 0, 1)`.

Pass the arguments in their order, or by name, as in `lerp(a: 0, b: 1, t: 0.5)`.

## Example {#example}

```soraoto example=lang-functions
title: "Built-in functions"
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

What you hear: over 4 bars it grows louder, slowly at first and faster later. The velocity varies a little from note to note.

## Numbers {#numbers}

| Function | Result |
|---|---|
| `abs(x)` | The value without its sign. `abs(-3st)` is `3st` |
| `min(a, b)` | The smaller one |
| `max(a, b)` | The larger one |
| `clamp(x, lo, hi)` | `x`, kept between `lo` and `hi` |
| `lerp(a, b, t)` | The value at the share `t` of the way from `a` to `b`. `t` is from 0 to 1 |
| `float(x)` | The value as a number |
| `int(x, rounding)` | The value as a whole number |

The values of `min`, `max`, `clamp` and `lerp` must be of the same kind. Pitches and values with a unit, such as `-6db`, work too.

`rounding` of `int` says what to do with a fraction. You may leave it out only when `x` is already whole.

| `rounding` | What it does |
|---|---|
| `floor` | The whole number below |
| `ceil` | The whole number above |
| `round` | The nearest one. Halfway between two, the even one |
| `trunc` | Drops the fraction |

## Curves {#curves}

Each takes a `t` from 0 to 1, and gives a value from 0 to 1.

| Function | How it moves |
|---|---|
| `linear(t)` | In a straight line |
| `ease_in(t)` | Starts slowly |
| `ease_out(t)` | Ends slowly |
| `ease_in_out(t)` | Starts and ends slowly |
| `step(t)` | Stays 0 until `t` is 1 |

They move like `ease_in` and the others that you write in an [automation](dsl-mix.md#automation).

## Repeatable chance {#random}

| Function | Result |
|---|---|
| `rand(seed, key)` | A number from 0 to just below 1 |
| `rand_range(seed, key, min, max)` | A value from `min` to `max` |
| `rand_bool(seed, key, probability)` | `true` with the share `probability`, from 0 to 1 |

Only `seed` and `key` decide the result. However often you play or export the song, the performance is the same.

- `seed` is a whole number. Another one gives another variation.
- `key` tells things apart. Pass `$n.id` for a different result for each note. Texts, whole numbers and lists of these work too.
- When one note needs several results, use different keys, such as `[$n.id, "time"]` and `[$n.id, "level"]`. The same `key` gives the same value.

## Chords {#chords}

For `ctx`, pass one item of a stream of chords, or its `chord`.

| Function | Result |
|---|---|
| `root(ctx)` | The root |
| `bass(ctx)` | The lowest tone. In `G/B`, that is B |
| `third(ctx)`, `fifth(ctx)` | The third, the fifth |
| `seventh(ctx)`, `ninth(ctx)` | The seventh, the ninth |
| `tone(ctx, n)` | Tone number `n` of the chord, from 1 |
| `degree(ctx, n)` | Tone number `n` of the key of the song, from 1. The song needs a `key` |
| `tones(ctx)` | A list of the tones of the chord. Each has [fields](lang-events.md#tone) |

Except for `tones`, the result is a tone without an octave. Use it to compare, as in `root($c) == degree($c, 5)`. A tone that the chord does not have is an error.

## Choosing pitches {#pitches}

For `tone`, pass one of the `tones`, or a tone without an octave such as `root($c)`.

| Function | Result |
|---|---|
| `pitch_class(pitch)` | The tone of a pitch, without its octave |
| `above(tone, pitch)` | The nearest `tone` from `pitch` upwards. It can be `pitch` itself |
| `below(tone, pitch)` | The nearest `tone` from `pitch` downwards. It can be `pitch` itself |
| `near(tone, pitch, range)` | The `tone` nearest to `pitch`. Of two equally near ones, the lower |
| `stack(tones, from)` | A list of pitches: the tones in their order, each above the one before, from `from` upwards |

For the `range` of `near`, pass a range such as `c3..c5`. Both ends belong to it. If no such tone is inside, the result is `null`. You may leave the range out.

## Making notes {#notes}

| Function | Result |
|---|---|
| `note(pitch, time, duration, velocity, chord, string, fret)` | A new note |
| `steps(start, end, by)` | A list of places: every `by` from `start`, up to just before `end` |

A `note` sounds when a `map` or `flat_map` returns it. You may leave out everything from `velocity` on. The `velocity` is then 0.8.

- With a chord in `chord`, you can find out later with [`chord` and `degree`](lang-events.md#note) which tone of which chord the note is.
- `string` and `fret` are those of a guitar. Write both, or none.

## Shapes on a guitar {#fingerings}

| Function | Result |
|---|---|
| `fingerings(ctx, tuning, frets, span, open, gaps, bass)` | A list of the shapes that play the chord |
| `fingering(ctx, tuning, before, by, frets, span, open, gaps, bass)` | The best shape, or `null` if there is none |

| Argument | What it does | Without it |
|---|---|---|
| `tuning` | The pitches of the open strings from the first string on, such as `[e4, b3, g3, d3, a2, e2]` | Always needed |
| `frets` | The highest fret to use | `12` |
| `span` | How many frets the fingers reach over | `4` |
| `open` | Uses open strings | `true` |
| `gaps` | A silent string may lie between two that sound | `true` |
| `bass` | Keeps only shapes whose lowest string plays the lowest tone of the chord | `false` |

For what a shape has, see [Fields of a shape](lang-events.md#shape).

Usually, `fingering` is what you need. The list of `fingerings` can have hundreds of shapes, and choosing with `min_by` takes time. Use it only to choose by a formula of your own.

Give `fingering` the shape before, or `null`, as `before`. In `by`, list the names of what should be small, the most important one first. A sum such as `"muted+high"` works, too.

| Name in `by` | What it compares |
|---|---|
| `high` | The highest fret |
| `width` | How many frets the fingers reach over |
| `muted` | How many strings are silent |
| `sum` | All frets added up |
| `lost` | How many notes of the chord are missing |
| `move` | How far the fingers move on strings that sound before and now |
| `changes` | How many strings begin or stop sounding |
| `shift` | How far the lowest position moves |

Without `by`, it compares `["high", "width", "muted", "sum"]`. With `before`, `move` and `changes` come first. This example stays near the shape before.

```soraoto example=fingering
title: "fingering"
tempo: 84
track Guitar { sound: SoraotoSynth.nylon_guitar  performance: guitar }
macro Near($input: Chords) -> Notes {
  let strings = [e4, b3, g3, d3, a2, e2]
  return $input
    |> scan([null, null]) |$s, $c| { [fingering($c, $strings, $s[0], bass: true), $c] }
    |> flat_map |$s| { $s[0].frets |> map |$f, $i| { [$f, $i] } |> filter |$x| { $x[0] != null } |> map |$x| { note($strings[$x[1]] + $x[0] * 1st, $s[1].time, $s[1].duration, 0.7, $s[1], $x[1] + 1, $x[0]) } }
}
section A 4 { chords { G | D | Em | C | }  Guitar = chords |> Near() }
```

## Voicings {#voicings}

| Function | Result |
|---|---|
| `close(from)` | Close together, from `from` upwards |
| `open(from)` | Wide: the second tone from below goes up an octave |

Use them as in `voicing: close(e3)` to [play along with the chords](dsl-chords.md#follow).

## Related pages {#related}

- [Expressions and operators](lang-expressions.md): calculations and conditions
- [Stream operators](lang-streams.md): `fold` and `map`
