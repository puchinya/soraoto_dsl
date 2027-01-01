# Enveloper

An effect that makes the start and the end of each note stronger or softer on their own. It works on loud and soft notes alike.

![The card of the Enveloper](../figures/en/device-enveloper.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| More punch in the drums | `attack_gain: 7db`, `sustain_gain: -2db`, `output: -2db` |
| Short, dry drums | `attack_gain: 2db`, `sustain_gain: -12db`, `sustain_time: 200ms` |
| More ring and room in the drums | `attack_gain: -2db`, `sustain_gain: 8db` |
| Rounder starts for pianos and plucks | `attack_gain: -8db`, `attack_time: 40ms` |

```soraoto example=enveloper
title: "Enveloper example"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { Enveloper { attack_gain: 7db  sustain_gain: -4db  output: -2db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

A stronger start raises the peaks. Lower `output` if it gets too loud.

## Presets {#presets}

::presets Enveloper *

## Controls {#controls}

::parameters Enveloper *
