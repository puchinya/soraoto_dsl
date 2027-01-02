# Macros

`|>` sends notes or chords through a macro. Read this topic with `name: "Arpeggio"` for all about one, or with `find: "guitar"` to search.

```soraoto section
section Verse 4 {
  chords { C | G/B | Am7 | Fmaj7 | }
  Bass = chords |> BassLine()
  Keys = chords |> ChordVoicing()
  Lead = chords |> Arpeggio(rate: 1/16, order: up_down, octave: 4, octaves: 2)
  Arp { @8 c4 e g c5 g4 e c e | %*3 | } |> Swing(amount: 0.6)
}
```

From chords:
- `BassLine()` holds the root, `BassLine("1.5.8.5.")` has degrees `1 3 5 7 8`; `WalkingBass()`
- `Arpeggio(rate: 1/8, order: up, octave: 4, octaves: 1)`; order: `up down up_down as_chord`
- `ChordVoicing(range: c3..c5, style: drop2, tones: rootless)`; style: `close open drop2 drop3`; tones: `full rootless shell power`; `bass: 2` adds the bass
- `ChordVoicing() |> Rhythm("a~a~a~a~")`: `a` all, `b` low, `c` others, `.` rest, `~` hold, `>` accent, `^` next chord early. Letters are 1/8; fill bars
- `GuitarVoicing() |> GuitarStrum("D.DU.UD.")`, for a track with `performance: guitar`

From notes:
- `Transpose(12st)`, `Quantize(grid: 1/16)`, `Swing(grid: 1/8, amount: 0.5)`, `Accent(every: 4)`
- `Humanize(timing: 10ms, velocity: 0.05, seed: 1)`

A macro of your own, `macro Up($input: Notes) -> Notes { return $input |> map |$n| { $n with { pitch: $n.pitch + 12st } } }`, uses operators; `name: "map"` tells of one.

On a track, `apply: Swing(amount: 0.5)` works on all its parts, and `humanize { timing: 5ms  velocity: 0.05  seed: 7 }` loosens it.
