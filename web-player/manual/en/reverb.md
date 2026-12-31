# Reverb

An effect that adds the sound of a room or a hall.

![The card of the Reverb](../figures/en/device-reverb.webp)

## When to use it {#use}

Put one on a bus and send several tracks to it, and they seem to play in the same room. [Share reverb and echo with a bus](sends.md) has the steps.

::presets Reverb *

```soraoto example=reverb
title: "Reverb example"
tempo: 76

track Piano { sound: SoraotoSynth.concert_grand  gain: -8db  send { Hall: -10db } }
bus Hall { effects { Reverb.hall { mix: 1.0  predelay: 30ms } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 { Piano { @4 [c4 e g]:2 [b3 d4 g]:2 | [a3 c4 e]:4 | [f3 a c4]:2 [g3 b d4]:2 | [c4 e g]:4 | } }
```

- On a bus, set `mix` to 1. The dry sound already comes from the tracks.
- If the sound gets cloudy, make `decay` shorter, or send less of the low tracks.
- If a voice or lead moves too far back, make `predelay` longer.

## Controls {#controls}

::parameters Reverb *
