# Soraoto Drum Machine

Choose the kit by the preset: `studio` neutral, `pop` bright and tight, `rock` low and long, `edm` hard and short, `lofi` dull and soft, `jazz` small, open and ringing, `analog` like an early drum machine. Write the drums by name.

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

## Which drums there are

| Family | Lanes |
|---|---|
| kick | `Kick` |
| snare | `Snare` `Rim` `Clap` |
| hat | `Hat` (`o` is open) `OpenHat` `PedalHat` |
| tom | `HighTom` `MidTom` `LowTom` `FloorTom` |
| cymbal | `Crash` `Ride` `RideBell` `Splash` `China` |
| perc | `Cowbell` `Tambourine` `Shaker` `Cabasa` `Maracas` `HighBongo` `LowBongo` `HighConga` `LowConga` `MuteConga` `HighTimbale` `LowTimbale` `HighAgogo` `LowAgogo` `Guiro` `Claves` `HighBlock` `LowBlock` `Triangle` `MuteTriangle` |

The keys are the ones of General MIDI, 35 to 82. Any other key is a closed hat.

## Good to know

- Every hit rings to its end, and the length of a note changes nothing. A closed or pedal hat stops an open one.
- Each family has `_tune`, `_decay` and `_level`: `DrumMachine.pop { snare_tune: 2  hat_level: -3db }`.
- Strong hits are louder and brighter. Strong and weak hits make a groove more than `humanize` does.
- `kit` cannot be automated. For another kit in another section use a second track.
- Each family is an output, too. `track Drums { sound: DrumMachine.pop  outputs { kick: KickBus } }` with `bus KickBus { effects { Compressor } }` takes the kick out of the track and into that bus. `room`, `drive` and the limit work on each output.
- `room` is only a short room. For a real reverb, send the track to a bus with `Reverb`.
