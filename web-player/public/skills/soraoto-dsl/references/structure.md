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

- `section Name N` lasts N bars. A longer part is an error; the rest of a shorter one is silent.
- The name of a part is a `track` of the song. Leave out tracks that do not play.
- `section New = Old { ... }` copies all and replaces what you write. An empty part is silent.
- `Lead = Verse.Lead` copies a part.
- `arrangement` lists what plays. `*2` plays twice, `(key: +2)` goes up by semitones. Without it, each section plays once.
- About the song, each a text and none needed: `title`, `artist`, `composer`, `genre`, `copyright`, `comment`.
- `key` of the song: `C.major`, `F#.minor`, `D.dorian`.
- In a section, `tempo: 90`, a curve `tempo { 126 -> 80 | % | }` or `meter: 3/4` count for that section only.
- In a part, `audio { 1.1 "audio/take.wv" { gain: -3db } }` plays an audio file from that bar and beat. Its track has no `sound:` and no notes. Only the user can add files; `read_song` lists them. `source_tempo: 100` (its own tempo) makes it follow the song; `stretch: 1.25`, `transpose: -2st`, `formant: 1st`, `mute: true`.
- `//` starts a comment.
