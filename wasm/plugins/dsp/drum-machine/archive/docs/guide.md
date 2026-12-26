# Soraoto Drum Machine

Choose the kit by the preset: `studio` neutral, `pop` bright and tight, `rock` low and long, `edm` hard and short, `lofi` dull and soft. Write the drums by name.

```soraoto
title: "Beat"
tempo: 120
meter: 4/4
track Drums { sound: DrumMachine.pop { punch: 0.8 } }
section Verse 1 {
  Drums { @16 Kick: x...x...x...x... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | }
}
arrangement { Verse }
```

## Which drum is which key

| Key | Drum |
|---|---|
| 35, 36 | kick |
| 37 | rim |
| 38, 40 | snare |
| 39 | clap |
| 46 | open hat |
| 41, 43, 45, 47, 48, 50 | toms, from low to high |
| 51, 53, 59 | ride |
| 49, 52, 55, 57 | crash |
| any other | closed hat |

## Good to know

- Every hit rings to its end. The length of a note changes nothing, and a closed hat does not stop an open one.
- The strength of a note is its loudness. Strong and weak hits make a groove more than `humanize` does.
- `kit` cannot be automated. For another kit in another section use a second track.
- `room` is only a short room. For a real reverb, send the track to a bus with `Reverb`.
