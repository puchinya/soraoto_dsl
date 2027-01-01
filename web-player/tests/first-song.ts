/** What a new visitor sees. */
export const FIRST_SONG = `title: "First Song"
tempo: 124
meter: 4/4
key: C.major

track Bass { sound: SoraotoSynth.pluck_bass  gain: -8db }
track Piano { sound: SoraotoSynth.concert_grand  gain: -9db }
track Drums { sound: SoraotoDrums.studio }

section Verse 4 {
  chords { C | G/B | Am7 | Fmaj7 | }
  Bass = chords |> BassRoot(octave: 2, mode: chord_bass)
  Piano = chords |> PianoVoicing(range: c3..c5, voice_leading: smooth)
}

section Chorus 4 {
  chords { C | G | F | G | }
  Bass = Verse.Bass
  Piano = Verse.Piano
  Drums {
    @16
    Kick:  x...x...x...x... | %*3 |
    Snare: ....X.......X... | %*3 |
    Hat:   xxxxxxxxxxxxxxxx | %*3 |
  }
}

arrangement { Verse Chorus }
`;
