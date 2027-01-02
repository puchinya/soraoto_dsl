# let and fragments

`let` gives a name to a value, a calculation or a piece of music. Use the name with a `$`.

```syntax
let name = value
let name($argument, $argument: Type = default) = value
```

## Example {#example}

```soraoto example=lang-let
title: "let and fragments"
tempo: 104
key: A.minor

let level = -8db
let half($x: Float) = $x * 0.5
let riff($top, $low: Pitch = a2) = { @8 $low $low c3 $low $top:2 g2:2 | }
let lift = $riff(e3) |> Transpose(5st)

track Bass { sound: SoraotoSynth.synth_bass  gain: $level }
track Pad { sound: SoraotoSynth.warm_pad  gain: ($level - 4db)  pan: $half(0.4) }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  let turn = { @4 a2 c3 d3 e3 | }
  Bass { $riff(e3) | $riff(top: g3, low: e2) | $lift | $turn | }
  Pad { @1 [a3 c4 e4] | [e3 g3 b3] | [d4 f4 a4] | [e3 g#3 b3] | }
}
```

What you hear: the bass riff takes another form in each bar. In the third bar it is a perfect fourth (5 semitones) higher.

## What it can hold {#kinds}

The form on the right of the `=` decides the kind.

| Right of `=` | Kind | Where to use it |
|---|---|---|
| `{ … }`, `notes { … }` | A fragment of notes | Inside the `{ }` of a part |
| `drums { … }` | A fragment of drums | Inside the `{ }` of a drum part |
| `chords { … }` | A fragment of chords | Inside `chords { }` |
| `lyrics { … }` | A fragment of lyrics | Inside `Lead.lyrics { }` |
| `curve { … }` | A movement of a value | An automation, as in `Lead.gain: $name`, and `pitch_curve` of a note |
| `effects { … }` | A chain of effects | Inside `effects { }` |
| `SoraotoSynth.ep_keys { … }` | An instrument or effect with its controls | `sound:`, inside `effects { }` |
| `{ let … return … }` | [A calculation](lang-let.md#block) | Settings, arguments and expressions |
| Anything else | A value or a calculation | Settings, arguments and expressions |

A fragment of notes, drums or chords can go through a macro first, as in `|> Transpose(5st)`. The name then stands for the result.

## Arguments {#arguments}

- Pass arguments in their order, as in `$riff(e3)`, or by name, as in `$riff(top: g3, low: e2)`. The name has no `$` there.
- You may leave out an argument that has a default, such as `= a2`.
- A `let` with arguments always needs its `( )`.
- Inside a fragment of notes, an argument that is a pitch can have a length or a mark, such as `$top:2`.

## Name values on the way {#block}

For a longer calculation, write `let` lines inside `{ }`, and give the result with `return`.

```soraoto example=lang-let-block
title: "A let that calculates"
tempo: 92
key: C.major

let middle($low, $high) = {
  let width = $high - $low
  return $low + $width / 2
}

track Pad { sound: SoraotoSynth.warm_pad  gain: $middle(-12db, -4db) }
section A 2 {
  Pad { @1 [c4 e4 g4] | [f3 a3 c4] | }
}
```

What you hear: the pad plays at −8 dB, halfway between −12 dB and −4 dB.

It is a calculation only when a `let` comes right after the `{`. Any other `{ … }` is a fragment of notes.

## Inside and outside a fragment {#inside}

A fragment follows the length of the bar, the chords and the key where you use it. These do not pass between the inside and the outside. Write what you need inside.

- The unit of length, such as `@8`
- The velocity, such as `!mf`
- The octave of a note without one
- A note that `~` holds

A fragment cannot contain `voice`, `bar`, `pickup`, `voicing` or `free`.

Put a fragment without a `|` into a bar, as you would a note. A fragment with a `|` stands alone between two `|`, as in `$riff(e3) |`. To repeat one, write `$turn*2 |`.

## Where a name can be used {#scope}

| Where you write it | Where you can use it |
|---|---|
| Outside everything in the file | In the whole song, also before the line of the `let` |
| Inside `section { }` | Only in that section |
| Inside a macro | Only in that macro, after the line of the `let` |

If names are the same, the inner one counts. The same place cannot have two of the same name, and a value cannot change later.

## Mistakes {#mistakes}

| What is written | How to correct it |
|---|---|
| `gain: level` | The name of a `let` needs a `$`: write `$level` |
| `gain: $level + 2db` | A calculation in a setting needs parentheses: `($level + 2db)` |
| `$riff` for one with arguments | Pass them, as in `$riff(e3)` |
| `let a = $b` with `let b = $a` | Names cannot use each other or themselves |
| A `let` that nothing uses | The sound is the same, but there is a warning. Delete it if you do not need it |

## Related pages {#related}

- [Loops and reuse](dsl-reuse.md): what to use it for
- [Expressions and operators](lang-expressions.md): the calculations that can stand after the `=`
- [Shared modules](modules.md): use it in other songs, too
