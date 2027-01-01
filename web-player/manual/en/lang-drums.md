# Drums

A drum part is a stack of rows (lanes), one for each drum. Each character is one step.

```syntax
TrackName { @unit !velocity Lane: steps | steps |  Lane: steps | }
```

## Example {#example}

```soraoto example=lang-drums
title: "Drums"
tempo: 98

let groove = drums {
  Kick:  x..x..x...x..... |
  Snare: ....X..g....X..g |
  Hat:   x.x.x.x.x.x.x.x. |
}

track Drums { sound: SoraotoDrums.pop }

section A 4 {
  Drums {
    @16
    loop { $groove  Hat: x.xxx.x.x.xxx.o. | }
    bar 4 { Snare: ....X..g..r.XxXf | }
    free { 1.1 Crash 1/4 }
  }
}
```

What you hear: a rhythm that takes all but the hi-hat from a fragment. In bar 4, the snare gets busier, and a cymbal opens the song.

## Lanes {#lanes}

- A lane is written `Name: steps | steps |`. The names are in [the list of drums](dsl-drums.md#lanes).
- Every lane begins at the start of the part. After a shorter one, the rest is silent.
- A lane can stand once in a `{ }`. Go on after the `|` for more bars.
- `@` sets the length of a step. Without it, a step is `@16`.
- Blanks between the steps do not count.
- Too few steps for a bar give a warning, and too many an error.

## Steps {#cells}

| Character | Hit | Velocity |
|---|---|---|
| `.` | None | |
| `x` | Normal | 0.8 |
| `X` | Loud | 1 |
| `g` | Soft | 0.35 |
| `o` | Open | 0.8 |
| `c` | Closed | 0.8 |
| `r` | Two in the halves of one step | 0.75 each |
| `f` | With a softer one right before it | 0.8, and 0.5 for the one before |

- For `Hat`, `x`, `X` and `g` are closed. `o` makes it open.
- The one before an `f` comes earlier by a quarter of a step or 20 milliseconds, whichever is shorter.

## Velocity {#strength}

With a `!` or [`Drums.dynamics`](lang-automation.md#dynamics) for the part, the velocities in the table are multiplied by that velocity ÷ 0.65, up to 1. With `!mf`, they stay as in the table. For a single step, use `free`, `X` or `g`.

## Repeat and replace {#repeat}

| Form | Meaning |
|---|---|
| `%`, `%*3` | The same as the bar before in the lane |
| `( … | … | )*4` | Repeats the bars inside, in the lane |
| `_` | A rest for the whole bar |
| `$groove` | Puts in a drum fragment. Only one, before the lanes, without a `|` |
| `$groove Hat: … |` | Replaces only `Hat` in the fragment |
| `bar 4 { Snare: … | }` | Replaces only `Snare` in bar 4 |

`loop`, `pickup`, `voice` and `free` work as in [a part with notes](lang-parts.md). In `free`, the name of a lane takes the place of the pitch: `2.4 Clap 1/16 !0.9`.

## What does not change {#fixed}

`Chorus(key: +2)` in the arrangement and the macro `Transpose` do not change drums.

## Related pages {#related}

- [How to write drums](dsl-drums.md): if this is your first time
- [Program drums](drums.md): how to enter them on the screen
