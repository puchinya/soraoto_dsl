# Loops and reuse

Ways to avoid writing the same thing again and again. When something changes, you change it in one place.

## Example {#example}

```soraoto example=dsl-reuse
title: "Loops and reuse"
tempo: 118
key: A.minor

let riff($top) = { @8 a2 a2 c3 a2 $top:2 g2:2 | }
let beat = drums {
  Kick:  x...x...x...x... |
  Snare: ....X.......X... |
}
let warm = effects { ChannelStrip { hpf_freq: 80hz  comp_ratio: 3 } }

macro Push($input: Notes, $level: Float) -> Notes {
  return $input |> Accent(every: 4, amount: $level) |> Humanize(timing: 4ms, velocity: 0.04, seed: 5)
}

track Drums { sound: SoraotoDrums.edm  gain: -4db }
track Bass { sound: SoraotoSynth.synth_bass  gain: -8db  effects { $warm } }
track Lead { sound: SoraotoSynth.pulse_lead  gain: -14db }
master { effects { Limiter { ceiling: -1db } } }

section A 8 {
  Drums { loop { $beat } }
  Bass { ( $riff(e3) | $riff(d3) | )*4 } |> Push(1.3)
  Lead { @2 a4 c5 | %*3 | e5 d5 | %*3 | bar 8 { @4 e5 d5 c5 b4 | } }
}
```

What you hear: the same bass riff goes on, with one note changing. The lead moves differently only in the last bar.

## Repeat {#repeat}

| How to write it | What it repeats |
|---|---|
| `%`, `%*3` | The bar before |
| `( … )*4` | The bars in the parentheses |
| `$riff*4` | A variable |
| `c4*4` | One note |
| `loop { … }` | Its bars, until the end of the section |
| `Chorus*2` | A section, in the arrangement |

The number is how often it plays in all. `bar 8 { }` and `bar 3..4 { }` replace just those bars after the repeats.

## Variables {#let}

Give something a name with `let`, and use it with a `$`.

```soraoto
let riff($top) = { @8 a2 a2 c3 a2 $top:2 g2:2 | }
```

With an argument such as `($top)`, each use can differ in one place. In `$riff(e3)`, `$top` is E3.

| Right of `=` | What it holds |
|---|---|
| `{ … }` | Notes |
| `drums { … }` | Drums |
| `chords { … }` | Chords |
| `lyrics { … }` | Words |
| `effects { … }` | A chain of effects |
| `curve { … }` | A movement of a value |
| `SoraotoSynth.ep_keys { … }` | An instrument or effect with its controls |
| `-6db`, `1/8` | A value or a calculation |

An `@`, a `!` or an octave outside a variable does not reach into it. Write them inside.

## Copy a part {#copy}

| How to write it | Meaning |
|---|---|
| `Lead = Verse.Lead` | The part of another section |
| `Double = Lead |> Transpose(12st)` | A part of the same section, an octave higher |
| `chords = Verse.chords` | The chords of another section |

## Macros {#macro}

`|>` sends the part on its left to the macro on its right. With several, they work from left to right.

- After `{ … }`: for that part.
- In `apply:` of a track: for all parts of the track.

With `macro`, as for Push above, you give several steps one name. For macros that change notes one by one, see [Create a macro](make-macro.md). [Standard macros](standard-macros.md) has the ones that come with Soraoto.

## All the rules {#reference}

- [let and fragments](lang-let.md)
- [How a part is built](lang-parts.md)
- [Definition of a macro](lang-macro.md)
