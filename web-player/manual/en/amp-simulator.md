# AmpSimulator

An effect that models a guitar or bass amplifier and its cabinet. It gives a plain string sound the body of a real amp in a room.

![The card of the AmpSimulator](../figures/en/device-amp-simulator.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| Clear strumming and arpeggios | `model: clean`, `drive: 6db`, `cabinet: combo` |
| Rock chords and riffs | `model: crunch`, `drive: 18db`, `cabinet: stack` |
| A singing solo | `model: lead`, `drive: 24db`, `middle: 3db` |
| A bass with a clear outline | `model: bass`, `drive: 16db`, `cabinet: bass` |

1. Choose the amplifier with `model`.
2. Set the amount of distortion with `drive`.
3. Shape the tone with `bass`, `middle` and `treble`. If a distorted riff gets muddy, lower `bass`.

```soraoto example=amp-simulator
title: "AmpSimulator example"
tempo: 112

track Guitar {
  sound: SoraotoSynth.clean_guitar
  effects { AmpSimulator { model: crunch  drive: 20db  cabinet: stack } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Guitar { @8 [e2 b2] [e2 b2] _ [g2 d3] _ [a2 e3] [a2 e3] _ | [e2 b2] [e2 b2] _ [g2 d3] _ [a2 e3] [g2 d3] _ | } }
```

Use a guitar or bass sound without distortion. A sound that is already distorted gets muddy. Put reverb and echo after the amp.

## Presets {#presets}

::presets AmpSimulator *

## Controls {#controls}

::parameters AmpSimulator *
