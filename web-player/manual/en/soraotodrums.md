# SoraotoDrums

The standard instrument for drums and percussion. It works out each sound instead of playing a recording, so you can change pitch and length freely.

![The card of SoraotoDrums](../figures/en/device-soraotodrums.webp)

## Choose a kit {#kits}

::presets SoraotoDrums *

```soraoto example=soraotodrums
title: "SoraotoDrums example"
tempo: 112
meter: 4/4

track Drums { sound: SoraotoDrums.pop { punch: 0.8  snare_tune: 2st } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Drums {
    @16
    Kick:  x...x...x...x... | %*3 |
    Snare: ....X.......X..g | %*2 | ....X...x.x.xXXX |
    Hat:   x.x.x.x.x.x.x.o. | %*3 |
    Crash: x............... | _ | _ | _ |
  }
}
```

See [How to write drums](dsl-drums.md) for the patterns in the source.

## Families {#families}

The controls for pitch, length and volume each work on one family.

| Controls begin with | Drums |
|---|---|
| `kick_` | Kick |
| `snare_` | Snare, Rim, Clap |
| `hat_` | Hat, OpenHat, PedalHat |
| `tom_` | HighTom, MidTom, LowTom, FloorTom |
| `cymbal_` | Crash, Ride, RideBell, Splash, China |
| `perc_` | Everything else, such as cowbell, shaker and congas |

## Multi-output {#outputs}

There is an output for each family: `kick`, `snare`, `hat`, `tom`, `cymbal` and `perc`. [Choose a destination](sends.md#outputs) to shape only that family in another bus. In the source, write [`outputs`](lang-routing.md#outputs).

`room`, `drive` and `output_gain` work on each output. With loud sounds, splitting them changes the sound a little.

## Controls of the whole kit {#whole}

The defaults are for SoraotoDrums without a preset.

::parameters SoraotoDrums kit tone punch room humanize drive output_gain

## Controls of each family {#each}

::parameters SoraotoDrums kick_* snare_* hat_* tom_* cymbal_* perc_*

## Good to know {#notes}

- Every sound rings to its end. The length of the note does not matter.
- A closed hi-hat or the pedal stops an open hi-hat.
- Loud hits are brighter, not only louder. Accents give a more natural groove than `humanize`.
- To change the kit within a song, use two tracks.
- To process only the kick, [split its output](soraotodrums.md#outputs).
