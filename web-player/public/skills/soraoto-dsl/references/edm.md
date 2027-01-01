# EDM

House 120 to 128 BPM, techno 128 to 140, drum and bass about 174. In blocks of 8 or 16 bars: intro, break, build, drop, break, drop, outro.

- Few chords, `vi IV I V` or one alone. Change the sound, not the notes: automate `filter_cutoff`, sends, noise.
- Kick on every beat. Bass off the kick or ducked by it. `Clap` on 2 and 4, open hat between beats.
- Build: filter opens, snare doubles, bass goes. Leave the last beat empty.
- Drop: kick, bass and one hook. Add or drop one thing each 4 or 8 bars.
- Keep kick and sub in the middle, pads and hooks wide.

```soraoto
title: "Drop Sketch"
tempo: 126
key: A.minor
track Hook { sound: SoraotoSynth.supersaw_lead  gain: 1db  duck { Kick.Kick: -6db } }
track Bass { sound: SoraotoSynth.synth_bass  gain: 7db  duck { Kick.Kick: -7db } }
track Kick { sound: SoraotoDrums.edm  gain: 4db }
track Tops { sound: SoraotoDrums.edm  gain: 0db }
master { effects { Limiter { input_gain: 3db } } }
section Build 4 {
  chords { vi | IV | I | V | }
  Hook { loop { @8 chord*8 | } }
  Hook.sound.filter_cutoff { 400hz -> 6khz ease_in }
  Tops { @16 Snare: x...x...x...x... | % | x.x.x.x.x.x.x.x. | xxxxxxxxxxxx.... | }
}
section Drop 4 {
  chords = Build.chords
  Hook { loop { @16 chord:3 chord:3 chord:2 _:2 chord:3 chord:3 | } }
  Bass { loop { @8 _ root2 _ root2 _ root2 _ root3 | } }
  Kick { @16 Kick: x...x...x...x... | %*3 | }
  Tops { @16 Clap: ....x.......x... | %*3 |  OpenHat: ..x...x...x...x. | %*3 | }
}
```
