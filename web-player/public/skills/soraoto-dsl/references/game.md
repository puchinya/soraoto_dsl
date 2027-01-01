# Game music

It loops: no long intro, no fade, and the last bar leads back to the first. It supports what happens, so keep it clear.

- Battle: 140 to 180 BPM, minor, ostinato, hits off the beat. `i bVI bVII`, `i bII`.
- Field: 90 to 130, open and light, modes such as `D.mixolydian`. Shop, menu: short, playful, few tracks.
- Ruins, tension: few notes, long tones, much space.
- One short theme, used in every scene with another tempo, mode or instrument.
- Many plays must not tire: change drums or the second line each 8 bars. Avoid harsh, loud highs.
- Loop: no crash at the very end, last chord V or bVII.

```soraoto
title: "Battle Sketch"
tempo: 152
key: E.minor
track Lead { sound: SoraotoSynth.pulse_lead  gain: 3db }
track Strings { sound: SoraotoSynth.synth_strings  gain: 1db }
track Bass { sound: SoraotoSynth.synth_bass  gain: 3db }
track Drums { sound: SoraotoDrums.rock  gain: 0db }
master { effects { Limiter { input_gain: 3db } } }
section Loop 4 {
  chords { Em | C | D | B7 | }
  Lead { @8 e5:3 f#5 g5:2 b4:2 | c5:3 e5 g5:4 | f#5:3 e5 d5:2 a4:2 | b4:4 d#5:4 | }
  Strings { loop { @16 e4 g b g e g b g e g b g e g b g | e4 g c5 g4 e g c5 g4 e g c5 g4 e g c5 g4 | d4 f# a f# d f# a f# d f# a f# d f# a f# | d#4 f# b f# d# f# b f# d# f# b f# d# f# b f# | } }
  Bass { loop { @8 root2 root root3 root2 root root3 root2 root | } }
  Drums { @16 Kick: x..x..x...x.x... | %*3 |  Snare: ....X.......X... | %*2 | ....X..x..x.X.xx |  Hat: x.x.x.x.x.x.x.x. | %*3 | }
}
```
