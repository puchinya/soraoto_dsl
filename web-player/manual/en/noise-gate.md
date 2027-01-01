# NoiseGate

An effect that turns down what is quieter than a level you set. It removes noise between sounds, or cuts the ring of drums short.

![The card of the NoiseGate](../figures/en/device-noise-gate.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| Less breath and room between the phrases of a recorded voice | `threshold: -42db`, `reduction: -12db`, `hold: 150ms`, `release: 250ms` |
| No noise from a distorted guitar | `threshold: -48db`, `hold: 80ms`, `release: 150ms` |
| Short drums | `threshold: -28db`, `attack: 0.5ms`, `hold: 40ms`, `release: 50ms` |

1. Raise `threshold` until the noise is gone.
2. If it cuts the ends of the notes, lower `threshold` or make `release` longer.
3. If the gate opens and closes quickly, raise `hold` or `hysteresis`.

Distortion and compression also make noise louder. Put the gate before them.

```soraoto example=noise-gate
title: "NoiseGate example"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { NoiseGate { threshold: -28db  attack: 0.5ms  hold: 40ms  release: 50ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... | } } }
```

## Presets {#presets}

::presets NoiseGate *

## Controls {#controls}

::parameters NoiseGate *
