# Macros

`|>` sends notes or chords through a macro. Read this topic with `name: "Arpeggio"` for all about one, or with `find: "guitar"` to search.

```soraoto section
section Verse 4 {
  chords { C | G/B | Am7 | Fmaj7 | }
  Bass = chords |> BassRoot(octave: 2, mode: chord_bass)
  Keys = chords |> PianoVoicing(range: c3..c5, voice_leading: smooth)
  Lead = chords |> Arpeggio(rate: 1/16, order: up_down, octave: 4, octaves: 2)
  Arp { @8 c4 e g c5 g4 e c e | %*3 | } |> Swing(amount: 0.6)
}
```

From chords:
- `BassRoot(octave: 2, mode: root)`, `WalkingBass(octave: 2, rate: 1/4)`
- `Arpeggio(rate: 1/8, order: up, octave: 4, octaves: 1)`; order: `up down up_down as_chord`
- `PianoVoicing(range: c3..c5, voices: 4)`, `PadVoicing(range: c3..c5)`
- `GuitarVoicing(style: open) |> GuitarStrum(style: pop8)`, for a track with `performance: guitar`

From notes:
- `Transpose(12st)`, `Quantize(grid: 1/16)`, `Swing(grid: 1/8, amount: 0.5)`, `Accent(every: 4)`
- `Humanize(timing: 10ms, velocity: 0.05, seed: 1)`

A macro of your own, `macro Up($input: Notes) -> Notes { return $input |> map |$n| { $n with { pitch: $n.pitch + 12st } } }`, uses operators; `name: "map"` explains one.

On a track, `apply: Swing(amount: 0.5)` works on all its parts, and `humanize { timing: 5ms  velocity: 0.05  seed: 7 }` loosens it.
