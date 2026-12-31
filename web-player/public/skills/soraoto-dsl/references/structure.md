# Sections and their order

```soraoto section
section Verse 2 { chords { C | F | }  Lead { @8 c5:8 | a4:8 | } }
section Chorus 2 { chords { F | G | }  Lead { @8 a4:8 | b4:8 | }  Keys { loop { @1 chord | } } }
section LastChorus = Chorus {
  Lead { bar 2 { @8 e5:8 | } }
  Keys { }
}
section Bridge 2 {
  chords = Chorus.chords
  Lead = Verse.Lead |> Transpose(12st)
}
arrangement { Verse Chorus*2 Bridge LastChorus(key: +2) }
```

- `section Name N` lasts N bars. A longer part is an error; a shorter one ends in silence.
- A part has the name of a `track`. Leave out silent ones.
- `section New = Old { ... }` replaces only what you write. An empty part is silent.
- `Lead = Verse.Lead` copies a part.
- `arrangement` lists what plays. `*2` plays twice, `(key: +2)` goes up by semitones. Without it, each plays once.
- Optional texts about the song: `title`, `artist`, `composer`, `genre`, `copyright`, `comment`.
- `key`: `C.major`, `F#.minor`, `D.dorian`.
- In a section, `tempo: 90`, a curve `tempo { 126 -> 80 | % | }` or `meter: 3/4` count only there.
- In a part, `audio { 1.1 "audio/take.wv" { gain: -3db } }` plays a file from there. Its track has no `sound:` or notes. The user adds files; `read_song` lists them. `source_tempo: 100` (its own tempo) follows the song; `stretch: 1.25`, `transpose: -2st`, `formant: 1st`, `mute: true`.
- Takes: `takes { take A { 1.1 "audio/a.wv" } take B { … } comp { 1.1 A 3.1 B 4.1 _ } }`; `comp` says which is heard where.
- `//` starts a comment.
