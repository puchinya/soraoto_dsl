# Anime opening

Often 150 to 190 BPM, about 90 seconds: a hook at once, short verse, a build, a wide chorus, a hard end.

- Chords: `IV V iii vi` and `vi IV V I`; `V/vi` pulls into the next bar. The last chorus may go up: `Chorus(key: +2)`.
- Lead: long high notes in the chorus, quick ones before it. Start early with `pickup`.
- Guitars left and right with the same riff, strings or a synth above, bass in eighths.
- Build: drums on every beat, a fill, one empty beat, then the chorus with `Crash`.

```soraoto
title: "Opening Sketch"
tempo: 172
key: D.major
track Lead { sound: SoraotoSynth.octave_lead  gain: 3db }
track Strings { sound: SoraotoSynth.strings_wide  gain: 0db }
track Guitar { sound: SoraotoSynth.driven_guitar  gain: 0db }
track Bass { sound: SoraotoSynth.picked_bass  gain: 2db }
track Drums { sound: SoraotoDrums.rock  gain: 0db }
master { effects { Limiter { input_gain: 3db } } }
section Chorus 4 {
  chords { IV | V | iii | vi | }
  Lead { @8 b4:3 d5 g5:4 | a5:3 g5 e5:4 | f#5:3 e5 c#5:4 | d5:6 _:2 | pickup { @8 f#4 a4 } }
  Strings = chords |> ChordVoicing(range: d4..d6)
  Guitar { @8 [g2 d3]*8 | [a2 e3]*8 | [f#2 c#3]*8 | [b2 f#3]*8 | }
  Bass { loop { @8 root1*8 | } }
  Drums { @16 Crash: x............... | _ | _ | _ |  Kick: x..x..x.x..x..x. | %*3 |  Snare: ....X.......X... | %*2 | ....X...X.X.XXXX |  Hat: x.x.x.x.x.x.x.x. | %*3 | }
}
arrangement { Chorus Chorus(key: +2) }
```
