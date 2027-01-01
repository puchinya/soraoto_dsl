# Rock

Often 100 to 170 BPM. A riff carries the song: intro riff, verse, chorus, riff, verse, chorus, solo, chorus.

- Chords: root and fifth, `I bVII IV`, or `vi IV I V`. In minor `i bVI bVII`.
- Guitars: the same part twice, left and right, a little different with `humanize`. In the verse mute or thin out, in the chorus let ring.
- Bass follows the roots of the riff. Kick and bass together.
- Snare on 2 and 4. `Hat` in the verse, `Crash` or `Ride` in the chorus.
- Lead: few notes, repeated. Rest while the riff speaks.

```soraoto
title: "Rock Sketch"
tempo: 138
key: E.minor
let riff = { @8 [e2 b]:2 [e2 b] [g2 d3]:2 [a2 e3]:3 | }
track GuitarL { sound: SoraotoSynth.driven_guitar  gain: 1db  pan: -0.7  humanize { timing: 6ms  velocity: 0.06  seed: 1 } }
track GuitarR { sound: SoraotoSynth.driven_guitar  gain: 1db  pan: 0.7  humanize { timing: 6ms  velocity: 0.06  seed: 2 } }
track Bass { sound: SoraotoSynth.picked_bass  gain: 3db }
track Drums { sound: SoraotoDrums.rock  gain: 0db }
master { effects { Limiter { input_gain: 3db } } }
section Riff 4 {
  GuitarL { $riff | $riff | $riff | @2 [c3 g3] [d3 a3] | }
  GuitarR = GuitarL
  Bass { ( @8 e1:2 e g:2 a:3 | )*3 @8 c2*4 d2*4 | }
  Drums { @16 Crash: x............... | _ | _ | _ |  Kick: x.....x.x.x..... | %*3 |  Snare: ....X.......X... | %*2 | ....X.......XXXX |  Hat: x.x.x.x.x.x.x.x. | %*3 | }
}
```
