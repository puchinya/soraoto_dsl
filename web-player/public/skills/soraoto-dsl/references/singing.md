# Judge and mend a voice

1. `render_song` (slow without rests in the line), then `measure_song` with `about: "vocal"` and the `channel` that sings. It names what stands out, with its line. `by: "note"` lists every note.
2. Look at `pitch_measured` first: few of many notes tell little about the song.
3. Mend one or two places with `edit_song`, render again, then `compare_renders` with `about: "vocal"`.
4. Stop when nothing stands out. Below `smallest_reported` a voice is only alive. Zero cents sounds like a machine.

```soraoto
track Vocal { sound: SuperSynth.vocal_ah  performance: vocal { language: "ja-JP" } }
section A 2 {
  Vocal { @4 c4 d{ pitch_curve: curve { 0.4st } } e:2!0.6 | f4:2{ pitch_curve: curve { -1st -> 0st 0st:3 } } g4{ gate: 0.8 } _ | }
  Vocal.lyrics { "ら ら ら ら ら" }
}
```

| Found | Try |
|---|---|
| below or above the pitch | `pitch_curve` the other way: 40 cents low is `0.4st` |
| many notes off by the same | `transpose` or the tuning of the sound |
| vowel late or early | another syllable or a longer note before |
| silence inside, stops early | shorter notes, a rest to breathe |
| louder, quieter | the strength: `!0.6` after the note |
| not heard, not steady | a pitch in the range of the voice |

- `cents` counts from the note with its `pitch_curve`. Slides, vibrato and consonants are not mistakes.
- A plugin has more: `read_plugin_guide`. In VOICEVOX `intonation`, `dynamics` and `key_range`.
