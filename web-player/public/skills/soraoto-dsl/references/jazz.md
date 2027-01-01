# Jazz

Swing 100 to 220 BPM, ballad 60 to 80. Head, solos over the same chords, head again. A form is 12 bars, or 32 as A A B A.

- Chords: sevenths and ninths. `ii7 V7 Imaj7` in many keys; in minor `iim7b5 V7b9 i7`.
- Swing the eighths of all tracks alike: `apply: Swing(amount: 0.7)`. Fast songs swing less.
- Bass walks in quarters. `WalkingBass` gives a first draft.
- Piano: short chords off the beat, with rests. Leave the root to the bass.
- `Ride` carries the time, `PedalHat` on 2 and 4, kick soft.
- Line: thirds and sevenths on strong beats, half steps into them. End phrases off the beat, then breathe.

```soraoto
title: "Swing Sketch"
tempo: 138
key: Bb.major
track Sax { sound: SoraotoSynth.tenor_sax  gain: 4db  apply: Swing(amount: 0.7) }
track Piano { sound: SoraotoSynth.concert_grand  gain: -1db  apply: Swing(amount: 0.7) }
track Bass { sound: SoraotoSynth.upright_bass  gain: 1db }
track Drums { sound: SoraotoDrums.jazz  gain: 2db  apply: Swing(amount: 0.7) }
master { effects { Limiter { input_gain: 3db } } }
section Head 4 {
  chords { Cm7 | F7 | Bbmaj7 | G7 | }
  Sax { @8 _ eb4 g4 bb4 d5:2 c5 a4 | _ g4 a4 c5 eb5 c5 a4 f4 | d4:3 f4 a4:2 _:2 | _ b4 d5 f5 ab5 f5 d5:2 | }
  Piano { voicing: close(e3)  loop { @8 _:3 chord _:2 chord _ | _ chord:2 _:5 | } }
  Bass = chords |> WalkingBass(octave: 2)
  Drums { loop { @8 Ride: x.xxx.xx |  PedalHat: ..x...x. |  Kick: g...g... | } }
}
```
