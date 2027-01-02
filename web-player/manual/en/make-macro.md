# Create a macro

Make macros of your own, starting with a short one. You can open each example in the app and try it.

A macro takes a performance and returns a changed one. The notes you wrote stay as they are, so you can remove the macro at any time.

## 1. Put several steps together {#combine}

Give one name to macros that you often use together.

```soraoto example=make-macro-combine
title: "Create a macro 1"
tempo: 96

macro Groove($input: Notes) -> Notes {
  return $input |> Swing(amount: 0.5) |> Humanize(timing: 6ms, velocity: 0.05, seed: 1)
}

track Drums { sound: SoraotoDrums.pop }
section A 4 {
  Drums { loop { Kick: x.....x.x....... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } } |> Groove()
}
```

What you hear: the rhythm swings, and sounds less like a machine.

- `$input` is the performance that comes in. It goes into the first argument.
- `Notes` stands for a stream of notes, and `-> Notes` says that notes come out as well.
- What follows `return` is the performance that comes out.
- Write `Groove()` with its `( )` even when it has no arguments.

## 2. Add arguments {#arguments}

Turn the values that you want to choose each time into arguments.

```soraoto example=make-macro-arguments
title: "Create a macro 2"
tempo: 96

macro Groove($input: Notes, $swing: Norm = 0.5, $loose: Norm = 0.05) -> Notes {
  return $input |> Swing(amount: $swing) |> Humanize(timing: 6ms, velocity: $loose, seed: 1)
}

track Drums { sound: SoraotoDrums.pop }
section A 4 {
  Drums { loop { Kick: x.....x.x....... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } } |> Groove(swing: 0.8)
}
```

What you hear: it swings more than example 1.

- `Norm` is a number from 0 to 1. For other types, see [Types and units](lang-types.md).
- `= 0.5` is the value when you leave the argument out.
- When you pass an argument by name, the name has no `$`.

## 3. Change the notes one by one {#change}

`map` takes the notes one at a time, and returns the changed ones.

```soraoto example=make-macro-change
title: "Create a macro 3"
tempo: 100
key: C.major

macro SoftOffbeats($input: Notes, $level: Norm = 0.5) -> Notes {
  return $input |> map |$n, $i| {
    if $i % 2 == 0 { $n } else { $n with { velocity: $n.velocity * $level } }
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  Keys { @8 loop { c4 e g e a g e g | } } |> SoftOffbeats(0.4)
}
```

What you hear: every other note is softer.

- `|$n, $i|` names the note and its number. Numbers start at 0.
- `$i % 2 == 0` is the condition “the number can be divided by 2”.
- `$n with { velocity: … }` makes a note that differs only in its velocity. The pitch is `pitch`, the length `duration`, and the start `time`.
- An `if` always needs an `else`. To leave a note as it is, return `$n`.

## 4. Add and remove notes {#more}

`flat_map` can return any number of notes for each one. To remove some, use `filter`.

```soraoto example=make-macro-more
title: "Create a macro 4"
tempo: 100
key: A.minor

macro Echo($input: Notes, $delay: BeatDuration = 1/8, $level: Norm = 0.4) -> Notes {
  return $input |> flat_map |$n| {
    [$n, $n with { time: $n.time + $delay  velocity: $n.velocity * $level }]
  }
}
macro OnlyHigh($input: Notes, $from: Pitch) -> Notes {
  return $input |> filter |$n| { $n.pitch >= $from }
}

track Lead { sound: SoraotoSynth.soft_pluck }
track Bell { sound: SoraotoSynth.kalimba  gain: -8db }
section A 4 {
  Lead { @4 loop { a4 c5 e4 g4 | } } |> Echo(delay: 3/16)
  Bell = Lead |> OnlyHigh(a4) |> Transpose(12st)
}
```

What you hear: soft notes follow the melody. A bell-like sound doubles only the two high notes, with the soft notes that follow them.

- All notes inside `[ … ]` play. An empty `[]` removes the note.
- `filter` keeps only the notes that fit the condition.
- Drum hits have no pitch. To choose them by their kind, write `$n.lane == Hat`.

## 5. Add repeatable chance {#random}

`rand` gives each note another number. With the same `seed`, the performance is always the same.

```soraoto example=make-macro-random
title: "Create a macro 5"
tempo: 92

macro Sparse($input: Notes, $keep: Norm, $seed: Int = 1) -> Notes {
  return $input
    |> filter |$n| { $n.lane != Hat || rand_bool($seed, [$n.id, "keep"], $keep) }
    |> map |$n| { $n with { time: $n.time + 1/128 * rand($seed, [$n.id, "time"]) } }
}

track Drums { sound: SoraotoDrums.lofi }
section A 4 {
  Drums { loop { Kick: x.......x.x..... |  Snare: ....X.......X... |  Hat: xxxxxxxxxxxxxxxx | } } |> Sparse(keep: 0.6, seed: 4)
}
```

What you hear: some hits of the hi-hat are missing, and each hit comes a tiny bit late, by a different amount.

Try other numbers for `seed` until you like the performance.

## 6. Make a performance from chords {#chords}

With `Chords` as the type of its first argument, a macro takes the chords. Inside, a standard macro is the easy way to turn them into notes.

```soraoto example=make-macro-chords
title: "Create a macro 6"
tempo: 104
key: C.major

macro Stabs($input: Chords, $length: BeatDuration = 1/8) -> Notes {
  return $input |> PianoVoicing(range: c3..c5) |> flat_map |$n| {
    [$n with { duration: $length }, $n with { time: $n.time + 3/8  duration: $length  velocity: 0.5 }]
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  chords { Cmaj7 | Am7 | Dm7 | G7 | }
  Keys = chords |> Stabs(1/16)
}
```

What you hear: short chords at the start of each bar and halfway through its second beat.

## 7. Build it yourself from the tones {#build}

`tones` gives the tones of a chord, and `note` makes notes. With `hits`, you can write the rhythm as letters.

```soraoto example=make-macro-build
title: "Create a macro 7"
tempo: 96
key: C.major

let wide($c, $low) = {
  let all = tones($c)
  let root = above(root($c), $low)
  return [$root] + stack($all |> drop(1), $root + 12st)
}
macro Wide($input: Chords, $low: Pitch = c3) -> Notes {
  return $input |> ahead |> flat_map |$c| {
    $wide($c, $low) |> map |$p| { note($p, $c.time, $c.duration, chord: $c) }
  }
}
macro Pattern($input: Notes, $rhythm: String) -> Notes {
  return $input |> hits($rhythm, letters: "bc") |> flat_map |$h| {
    let level = if $h.accent { 0.9 } else { 0.6 }
    return $h.items
      |> filter |$n| { ($n.degree == 1) == ($h.letter == "b") }
      |> map |$n| { $n with { time: $h.time  duration: $h.duration  velocity: $level } }
  }
}

track Keys { sound: SoraotoSynth.ep_keys }
section A 4 {
  chords { Cmaj7 | Am7 | Dm7 | G7 | }
  Keys = chords |> Wide() |> Pattern("b~c~b~^c~")
}
section B 2 {
  chords { Fmaj7 | C | }
  Keys = chords |> Wide() |> Pattern(">b~~~>c~~~")
}
```

What you hear: a low root and the chord above it take turns. At the end of each bar, the chord changes early to the next one.

- With `let` lines inside its `{ }`, a `let` works like a function of your own.
- `stack` puts the tones on top of each other, from below.
- Because of `chord: $c`, a later macro can find out with `$n.degree` which tone of the chord a note is.
- What `b` and `c` mean in `hits` is up to this macro. `^` plays the next chord early.
- Because of `ahead`, the last notes of A are the first chord of B.

## When it does not work {#trouble}

| What happens | How to correct it |
|---|---|
| An error says that there is no such macro | Check small and large letters. Another error inside can also keep the macro from being made |
| `velocity` is out of its range | Keep it inside with `min($x, 1)` or `clamp($x, 0, 1)` |
| An error says that it gives the same event twice | Copy notes with `flat_map`, not with `merge` |
| An error says that `return` or `else` is expected | Neither can be left out |
| The last note is cut off or missing | Nothing plays past the end of the section. Start the note earlier, or make the section longer |

## Related pages {#related}

- [Definition of a macro](lang-macro.md): where to put it, and in which order macros work
- [Stream operators](lang-streams.md): all of `map`, `filter` and the others
- [Fields of notes and chords](lang-events.md): what can follow `$n.`
- [Standard macros](standard-macros.md): 12 macros to combine
