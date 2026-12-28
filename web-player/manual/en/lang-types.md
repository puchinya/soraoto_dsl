# Types and units

The kinds of values (types), and how to write units. With a type on an argument of a variable or a macro, a value of the wrong kind is an error right where you pass it.

Write the type after the name of the argument and a `:`. The type of what a macro returns stands after the `->`.

```syntax
let name($argument: Type) = …
macro Name($input: Notes, $argument: Type) -> Notes { … }
```

## How to write values {#literals}

| Kind | Examples |
|---|---|
| Whole number | `4`, `-12`, `1_000` |
| Number | `0.65`, `50%` (the same as `0.5`) |
| True or false | `true`, `false` |
| Text | `"text"` |
| Pitch | `c4`, `f#3`, `bb2` |
| Range | `c3..c5` |
| List | `[e4, b3, g3]` |
| No value | `null` |

The `_` only separates the digits of a large number. It does not change the value.

## Units {#units}

| Unit | Meaning | Examples |
|---|---|---|
| `db` | Volume | `-6db` |
| `hz`, `khz` | Frequency | `800hz`, `2khz` |
| `s`, `ms` | Seconds, milliseconds | `0.4s`, `25ms` |
| `st`, `cent` | Semitones, hundredths of a semitone | `12st`, `7cent` |
| `bpm` | Tempo | `120bpm` |
| `bit` | Number of bits | `24bit` |
| `beat`, `bar` | Number of beats or bars | `2beats`, `1bar` |
| None | Length of a note | `1/8`, dotted `1/8d`, triplet `1/8t` |

`1beat` is always one quarter note. The length of `1bar` depends on the meter where you use it.

## Types of performances {#performances}

| Type | What it holds |
|---|---|
| `Notes` | Notes and drum hits |
| `Performance` | The same as `Notes` |
| `Chords` | Chords |
| `Stream` | Any of notes, chords and calculated values |

## Types of numbers {#numbers}

| Type | Values |
|---|---|
| `Int`, `Int64` | Whole numbers |
| `Int8`, `Int16`, `Int32` | Whole numbers: −128 to 127, −32768 to 32767, about ±2.1 billion |
| `UInt8`, `UInt16`, `UInt32`, `UInt64` | Whole numbers from 0. `UInt8` goes to 255, `UInt16` to 65535, `UInt32` to about 4.3 billion |
| `Float` | Numbers |
| `Norm`, `Velocity`, `Expression` | Numbers from 0 to 1 |
| `Pan`, `Balance` | Numbers from −1 to 1 |
| `Width` | Numbers from 0 to 2 |

If you are not sure, use `Int` to count or number things, and `Norm` for shares and velocities.

## Types with a unit {#measures}

| Type | Values |
|---|---|
| `Db` | A volume such as `-6db` |
| `Hz` | A frequency such as `800hz` |
| `Time` | A time such as `25ms` |
| `Semitone`, `Interval`, `Cent` | A difference of pitch such as `12st` or `7cent` |
| `Bpm` | A tempo such as `120bpm` |
| `BitDepth` | A number of bits such as `24bit` |
| `BeatDuration`, `Duration`, `Beat` | A length such as `1/8`, `2beats` or `1bar` |
| `MusicalTime`, `MusicalDuration` | The same. Names for a place and a length in the song |

## Other types {#others}

| Type | Values |
|---|---|
| `Bool` | `true` or `false` |
| `String` | A text such as `"text"` |
| `Pitch` | A pitch such as `c4` |
| `PitchClass` | A tone without an octave, such as the result of `root($c)` |
| `Chord` | One chord, such as `$c.chord` |
| `Range`, `Range<Pitch>` | A range such as `c3..c5`. The type of its ends stands inside `< >` |
| `List`, `List<Pitch>` | A list such as `[e4, b3]`. The type of its items stands inside `< >` |

## Conversion {#convert}

Only a whole number becomes a number by itself. You can pass `1` to an argument of the type `Float` or `Norm`.

Nothing else changes by itself. A plain `12` where semitones belong is an error, so write `12st`. To make a whole number, use [`int`](lang-functions.md#numbers).

## Without a type {#omitted}

You may leave out the types of the arguments of a `let` and of a macro. They then take anything, and a wrong value is an error only where the inside uses it. The type that a macro returns is always needed.

## Related pages {#related}

- [Expressions and operators](lang-expressions.md): what you can calculate with each type
- [Fields of notes and chords](lang-events.md): the values inside a macro
