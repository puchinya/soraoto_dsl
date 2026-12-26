# Chords

`chords` in a section makes no sound. Other parts follow it.

```soraoto section
section Verse 4 {
  chords { C | G/B | Am7:3 Am7/G | F G | }
  Bass { loop { @8 root2:2 root fifth:2 root bass:2 | } }
  Keys { voicing: close(c4)  @4 _ chord _ chord | %*3 | }
}
```

- Names: `C Cm C7 Cmaj7 Cm7 CmM7 C6 Cdim Caug Csus4 C7sus4 Cadd9 Cm7b5 C7#9 C/E`, sharps and flats as `F#m7 Bbmaj7`. `N.C.` for none.
- Numerals follow `key`: `I V/vi vi IV`.
- Chords without a length share the bar evenly. With `:N` the unit is a quarter: `Am7:3 G`.
- In a part, `root third fifth seventh ninth bass chord` stand for a note of the chord. The number says the octave of the root: `root2`, `fifth3`. `chord` has none; `voicing: close(c4)` or `open(c3)` places it.
- `seventh` and `ninth` are errors when the chord has none.
- These words need a chord at that moment, so write `chords` for the whole section.
- `chords = Verse.chords` copies them from another section.
- Macros make parts from chords: `Piano = chords |> PianoVoicing(range: c3..c5)`. See `macros`.
