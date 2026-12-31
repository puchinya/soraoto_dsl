# Definition of a macro

`macro` makes a step that takes a performance and returns a new one. It is a function that changes notes, and not a macro that rewrites the source. If this is your first one, start with [Create a macro](make-macro.md).

```syntax
macro Name($input: Notes, $argument: Type = default) -> Notes {
  let name = expression
  return expression
}
```

## Example {#example}

```soraoto example=lang-macro
title: "Definition of a macro"
tempo: 120
key: E.minor

macro Lift($input: Notes, $by: Semitone = 12st, $from: Pitch = c4) -> Notes {
  let low = $input |> filter |$n| { $n.pitch < $from }
  let high = $input |> filter |$n| { $n.pitch >= $from }
  return $high |> Transpose($by) |> merge($low)
}

track Bass { sound: SoraotoSynth.picked_bass  gain: -6db }
track Lead { sound: SoraotoSynth.pulse_lead  gain: -14db  apply: Lift(from: b4) }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Bass { @8 loop { e2 e2 b2 e2 g2 e2 b2 d3 | } } |> Lift(by: 7st, from: b2)
  Lead { @4 loop { e4 g4 b4 g4 | } }
}
```

What you hear: only the high notes of the bass go up a perfect fifth (7 semitones). In the lead, only B4 goes up an octave.

## Rules {#rules}

- The name must differ from those of the standard macros and the built-in functions.
- The first argument is the performance that comes in. Its type is `Notes` or `Chords`.
- From the second argument on, you may leave out the type and the default. An argument without a default must always be passed. A default cannot use other arguments.
- Inside, there can only be `let` lines and one `return` at the end. A macro cannot stop halfway.
- A `let` inside works after its line. It cannot have arguments.
- A macro can use other macros, but not itself.
- A macro that returns `Notes` cannot return a stream of calculated values.

From outside, a macro can use only the `let` lines outside everything in the song, and other `macro` definitions.

## Where to put it {#places}

| Place | What it changes |
|---|---|
| `Lead { … } |> Lift()` | All voices of that clip |
| `Double = Lead |> Lift()` | The copied performance, after the macros of the clip it comes from |
| `Keys = chords |> Stabs()` | The chords of the section. The macro must take `Chords` |
| `let x = { … } |> Lift()` | That fragment |
| `apply: Lift()` of a `track` or `group` | All clips of the tracks inside |

With several `|>`, they work from left to right. The performance for `$input` comes from the left of the `|>`, so the `( )` starts with the second argument.

## The order {#order}

1. Repeats and fragments become actual notes.
2. `Chorus(key: +2)` of the arrangement moves the pitches.
3. `!mf`, `>` and the like decide the velocities and lengths.
4. The `|>` of the clip work, from the left.
5. The `apply:` of the track works, then that of the group.
6. `r` and `f` of the drums and the `grace` of notes become actual notes.
7. `humanize { }` works.

So `$n.velocity` inside a macro is the velocity after all marks. An `r` of the drums is still one note there.

## Before and after the section {#edges}

- A note that moves before the start of the song begins at the start of the song.
- A note that moves to the end of the section or later does not play.
- A note that goes past the end of the section is cut there.

## Always the same result {#same}

Macros work before anything plays. The same song always gives the same performance, in playback and in an export. A macro cannot ask for the time of day or use the network.

One macro can make up to 1 million notes, and the whole song up to 10 million.

## Use it in other songs {#share}

Move it into a [shared module](modules.md) to use it in other songs, too.

## Related pages {#related}

- [Stream operators](lang-streams.md): `filter` and `merge`
- [Types and units](lang-types.md): the types of arguments
- [Standard macros](standard-macros.md): the 12 that come with soraoto
