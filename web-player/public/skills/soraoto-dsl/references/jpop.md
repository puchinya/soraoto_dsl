# J-POP

Often 90 to 150 BPM. Intro, A, B, chorus, again, bridge, last chorus. A is low and sparse, B rises, the chorus is highest.

- Chords: `IVmaj7 V iii7 vi7` moves on and on; `ii7 V I` closes. Slash chords make the bass walk.
- Melody: many syllables, small steps, one leap in the chorus. Off beats sound light. A voice fits about `a3` to `d5`.
- Keys on the off beats, a clean guitar or pluck between the words, bass that answers the kick.
- B: fewer drums, longer chords, then a fill.
- Give words? See `lyrics`, and `sounds` for singing voices.

```soraoto
title: "Pop Sketch"
tempo: 124
key: F.major
track Lead { sound: SoraotoSynth.soft_lead  gain: 5db }
track Keys { sound: SoraotoSynth.ep_keys  gain: 0db }
track Pluck { sound: SoraotoSynth.soft_pluck  gain: -3db  pan: 0.3 }
track Bass { sound: SoraotoSynth.round_bass  gain: 5db }
track Drums { sound: SoraotoDrums.pop  gain: 4db }
master { effects { Limiter { input_gain: 3db } } }
section Chorus 4 {
  chords { IVmaj7 | V7 | iii7 | vi7 | }
  Lead { @8 d5 c5 a4 c5:2 a4 g4 a4 | g4:3 c5:3 _:2 | c5 a4 g4 a4:2 e4 g4 a4 | f4:6 _:2 | }
  Keys { voicing: close(c4)  loop { @8 _ chord _ chord:2 chord _ chord | } }
  Pluck = chords |> Arpeggio(rate: 1/16, order: up_down)
  Bass { loop { @8 root2:3 root2 fifth2:2 root3 root2 | } }
  Drums { @16 Kick: x.....x.x....... | %*3 |  Snare: ....X.......X..g | %*3 |  Hat: x.xxx.x.x.xxx.o. | %*3 | }
}
```
