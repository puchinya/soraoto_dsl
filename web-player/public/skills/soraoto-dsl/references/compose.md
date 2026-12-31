# Make a whole song

1. Settle kind, mood, tempo, key and length. Topics `anime jpop rock edm jazz game` tell habits, not rules. `read_sample` shows whole songs.
2. Plan sections so that each differs from the last in tracks, height or rhythm. The chorus is the fullest.
3. Write chords, bass and drums of two sections, then the melody, then the rest. `check_song`, then `create_song`.
4. Choose sounds (`sounds`), each with its own range. Gains near 0 db, then `Limiter` with `input_gain`, give about -14 LUFS.
5. Without a render: `measure_song` with `harmony`, `melody`, `rhythm`, `structure`.
6. Try a change before it is in the song: `render_song` with `edits`, `compare_renders`, `ask_user`. Take it over with `restore_render`.
7. Add sections, render all, go on with `evaluate`.

```soraoto
key: A.minor
let idea = { @8 a4:3 c5 b4:2 e4:2 }
track Lead { sound: SoraotoSynth.soft_lead  gain: 4db }
track Keys { sound: SoraotoSynth.ep_keys  gain: 1db }
master { effects { Limiter { input_gain: 3db } } }
section Verse 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Lead { $idea | @8 a4:6 _:2 | $idea | @8 g4:8 | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
section Chorus = Verse {
  Lead { loop { @8 c5:3 e5 d5:2 b4:2 | } bar 4 { @8 d5:8 | } }
}
arrangement { Verse Chorus }
```

- Melody: one short idea, repeated, then changed. Chord notes on strong beats, steps between, rests to breathe.
- Macros write chords and bass. Write the melody yourself.
- Do not copy a melody that exists.
