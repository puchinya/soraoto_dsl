# Expressions and operators

How to calculate values. Expressions can stand on the right of a `let`, inside a macro, and in parentheses as the value of a setting.

## Example {#example}

```soraoto example=lang-expressions
title: "Expressions and operators"
tempo: 108
key: C.major

macro Shape($input: Notes, $kind: String) -> Notes {
  let base = match $kind { "soft" => { 0.3 }  "hard" => { 0.7 }  _ => { 0.5 } }
  return $input |> map |$n, $i| {
    let strong = $i % 4 == 0 || $n.pitch >= c5
    return if $strong { $n with { velocity: min($base + 0.3, 1) } } else { $n with { velocity: $base } }
  }
}

track Keys { sound: SoraotoSynth.ep_keys  gain: -6db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Keys { @8 loop { c4 e g e a g c5 g4 | } } |> Shape("soft")
}
```

What you hear: only every fourth note and the C5 are strong.

## Operators {#operators}

Those further up are calculated first. Those in the same row go from left to right.

| Operator | What it does | Example |
|---|---|---|
| `.`, `[ ]` | Takes a field, or an item of a list. Items count from 0 | `$n.pitch`, `$pair[1]` |
| `with` | Makes a copy with some changes | `$n with { velocity: 0.5 }` |
| `-`, `!` | Changes the sign. Turns true into false and back | `-$x`, `!$loud` |
| `*`, `/`, `%` | Multiplies, divides, gives the rest of a division | `$i % 4` |
| `+`, `-` | Adds, subtracts | `$n.pitch + 12st` |
| `..` | Makes a range | `c3..c5` |
| `==`, `!=`, `<`, `<=`, `>`, `>=` | Compares | `$n.pitch >= c5` |
| `&&` | Both are true | `$a && $b` |
| `||` | At least one is true | `$a || $b` |
| `|>` | Sends the stream on the left to the step on the right | `$input |> take(8)` |

Use `( )` to change the order. Comparisons cannot follow each other as in `1 < $x < 3`. Write `1 < $x && $x < 3`.

## What each type can do {#by-type}

| Calculation | Result |
|---|---|
| `+`, `-`, `*`, `%` of two whole numbers | A whole number |
| `/` of two whole numbers | A number. `1 / 4` is 0.25 |
| Anything with a number that is not whole | A number |
| `+`, `-` of the same unit | The same unit, as in `-3db + 2db` |
| `*`, `/` of a value with a unit and a number | The same unit, as in `10ms * 3` |
| `+`, `-` of a pitch and semitones | A pitch. `c4 + 7st` is G4 |
| `+`, `-` of a tone without an octave and semitones | A tone without an octave, as in `root($c) + 7st` |
| `-` of two pitches | Semitones. `g4 - c4` is `7st` |
| `+`, `-` of two lengths | A length, as in `1/4 + 1/8` |
| `*`, `/` of a length and a whole number | A length |
| `*` of a length and a number from 0 to 1 | A length, as in `$n.duration * 0.5` |
| `+` of two lists | One list after the other. `[1, 2] + [3]` is `[1, 2, 3]` |

> [!CAUTION]
> `1/4` is the length of a note, and `1 / 4` is a division. Put spaces around the `/` to divide.

For one and a half times a length, write `$n.duration * 3 / 2`. A length cannot be multiplied by a fraction above 1.

You cannot add `1/8` and `10ms`. To move the start of notes by a time, use [`shift`](lang-streams.md#shift).

Lists can be compared, too. The first items that differ decide, so `[1, 5] < [2, 0]` is true.

## if {#if}

```syntax
if condition { value } else { value }
if condition { value } else if condition { value } else { value }
```

It becomes the value that fits the condition. Because it always gives a value, it needs an `else`.

## match {#match}

```syntax
match value {
  form => { value }
  form if condition => { value }
  _ => { value }
}
```

It compares from the top and becomes the value of the first form that fits. A form is a number, a text, a name, `true`, `false` or `null`. `_` fits everything. When nothing fits, it is an error, so end with `_`.

## with {#with}

```syntax
value with { field: value  field: value }
```

It leaves the note as it is, and makes a copy in which only these fields differ. For the fields that can change, see [Fields of notes and chords](lang-events.md#note).

## Related pages {#related}

- [Built-in functions](lang-functions.md): `min`, `rand` and others
- [Types and units](lang-types.md): how to write values
