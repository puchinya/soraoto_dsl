# Lyrics

The player shows the words while it plays; the voice gets the reading. Where the two differ, write `shown{reading}`: shown is what a reader understands, reading is what the voice can say.

```soraoto
track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" } }
section A 1 {
  Vocal { @8 c4 d e f g:4 | }
  Vocal.lyrics { "今日{きょ}{う}は{わ}晴{は}れ |" }
}
```

- Japanese: show normal spelling, not kana only for the voice. Each kana is a unit and needs no reading, but `は{わ}`, `へ{え}` as particles do. Kanji, digits and foreign words do: kana, one `{ }` per note.
- `|` ends a line on the screen.

```soraoto
track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "en-US" } }
section Verse 2 {
  Vocal { @4 c4 d e f | g4:2 e:2 | }
  Vocal.lyrics { "Hel lo / big world" "sing _" }
  Vocal.lyrics 2 { "Sec ond / verse is" "here _" }
}
arrangement { Verse Verse(lyrics: 2) }
```

- As many units as notes, in order, one to each. In English a space parts syllables and `/` parts words.
- `_` holds the unit before for one more note. `.` skips a note.
- `Verse(lyrics: 2)` sings `lyrics 2`.
- The built-in voice sings a vowel, not the words.
- `c4{ phoneme_offsets: [-30ms, 10ms] }` moves the starts of the phonemes. One value more moves the end of the last, before a rest. Some voices cannot.
- A plugin may sing them: search the sounds for `sing` or `voice`, also in the language of the user. Put its `import plugin` line at the top.
