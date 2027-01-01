# MultibandCompressor

An effect that splits the sound into lows, mids and highs and compresses each on its own. A loud kick no longer pulls down the cymbals and the voice.

![The card of the MultibandCompressor](../figures/en/device-multiband-compressor.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| Hold a whole song together gently | `ratio` of each band from 1.5 to 2, `knee: 10db` |
| Even out only the lows | `low_ratio: 4`, `low_threshold: -28db`, `mid_ratio: 1`, `high_ratio: 1` |
| Hold back only harsh highs | `high_ratio: 3`, `high_threshold: -32db`, `low_ratio: 1`, `mid_ratio: 1` |

1. Set the borders with `low_crossover` and `high_crossover`.
2. Lower the `threshold` of each band until its level is even.
3. Bring back what was lost with the `gain` of each band.

```soraoto example=multiband-compressor
title: "MultibandCompressor example"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
}
track Bass {
  sound: SoraotoSynth.finger_bass
}
master {
  effects {
    MultibandCompressor { low_threshold: -20db  low_ratio: 3  high_threshold: -28db  output: 1db }
    Limiter { ceiling: -1db }
  }
}

section A 2 {
  Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } }
  Bass { @8 loop { a1 a1 _ a1 c2 _ g1 g1 | } }
}
```

To even out a single instrument, the [Compressor](compressor.md) is simpler. On the master, put it before the [Limiter](limiter.md).

## Presets {#presets}

::presets MultibandCompressor *

## Controls {#controls}

::parameters MultibandCompressor *
