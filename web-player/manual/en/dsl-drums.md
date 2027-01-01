# How to write drums

Each drum has a row, and each character is one step.

## Example {#example}

```soraoto example=dsl-drums
title: "How to write drums"
tempo: 104

track Drums { sound: SoraotoDrums.rock }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Drums {
    @16
    Kick:  x...x...x.x..... | %*3 |
    Snare: ....X..g....X... | %*2 | ....X..g.r.xXXXX |
    Hat:   x.x.x.x.x.x.x.o. | %*3 |
    Crash: X............... | _ | _ | _ |
  }
}
```

What you hear: a basic rock beat. In the second half of bar 4, the snare builds up with a roll.

## The characters {#cells}

| Character | Meaning | Velocity |
|---|---|---|
| `.` | Rest | |
| `x` | Normal hit | 0.8 |
| `X` | Loud hit | 1 |
| `g` | Soft hit (ghost note) | 0.35 |
| `o` | Open hit, for the hi-hat | 0.8 |
| `c` | Closed hit | 0.8 |
| `r` | Two hits in one step | 0.75 |
| `f` | Hit with a light one right before it (flam) | 0.8 |

A step is a sixteenth note unless you say otherwise, so a bar of 4/4 has 16 steps. `@8` makes them eighths, and `@8t` triplets. Spaces inside a bar do not count, so you can write groups of four.

To make everything softer, write `!mp` or similar before the rows.

## The drums {#lanes}

| Kind | Names |
|---|---|
| Basic | `Kick`, `Snare`, `Rim`, `Clap` |
| Hi-hat | `Hat`, `OpenHat`, `PedalHat` |
| Toms | `HighTom`, `MidTom`, `LowTom`, `FloorTom` |
| Cymbals | `Crash`, `Ride`, `RideBell`, `Splash`, `China` |
| Hand percussion | `Cowbell`, `Tambourine`, `Shaker`, `Cabasa`, `Maracas`, `Guiro`, `Claves` |
| Hand drums | `HighBongo`, `LowBongo`, `MuteConga`, `HighConga`, `LowConga`, `HighTimbale`, `LowTimbale` |
| Others | `HighAgogo`, `LowAgogo`, `HighBlock`, `LowBlock`, `MuteTriangle`, `Triangle` |

Capital letters matter.

## Change only a part {#change}

- The same as the bar before: `%`. `%*3` is for three bars.
- A silent bar: only `_`.
- Another snare in bar 4: `bar 4 { Snare: ....X...xxxxXXXX | }`
- Start from a variable: rows after `$groove` replace only its rows with the same names.

## Keep in mind {#notes}

- Two rows for the same drum in one `{ }` are an error.
- A part cannot have both notes and rows of drums.

## All the rules {#reference}

- [Drums](lang-drums.md)
