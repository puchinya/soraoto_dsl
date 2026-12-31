# Lyrics

```soraoto
track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "en-US" } }

section Verse 2 {
  Vocal { @4 c4 d e f | g4:2 e:2 | }
  Vocal.lyrics { "Hel lo / big world" "sing _" }
  Vocal.lyrics 2 { "Sec ond / verse is" "here _" }
}
arrangement { Verse Verse(lyrics: 2) }
```

- Units go to the notes in order, one to a note. In English a space parts syllables and `/` parts words.
- In Japanese (`language: "ja-JP"`) each kana is a unit: `"きみのこえが"`.
- `_` holds the unit before for one more note. `.` skips a note.
- The number of units must fit the number of notes.
- `lyrics 2` is for a second time through; `Verse(lyrics: 2)` chooses it.
- The built-in voice sings a vowel. It does not speak the words.
- `c4{ phoneme_offsets: [-30ms, 10ms] }` moves where the 1st, 2nd … phoneme of that note begins, from where the voice puts it. One value more moves the end of the last one, if a rest follows. Only voices that can do it use this; others give a warning.
- A plugin may sing them: search the sounds for `sing` or `voice`, and try each language of the user, too. Put its `import plugin` line at the top.
