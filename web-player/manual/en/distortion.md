# Distortion

An effect that distorts the sound. A little adds warmth and density, a lot makes it fierce.

![The card of the Distortion](../figures/en/device-distortion.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| A warmer voice or keyboard | `mode: saturation`, `drive: 6db` |
| A guitar or electric piano that just breaks up | `mode: overdrive`, `drive: 18db`, `low_cut: 120hz` |
| A bass that small speakers can play | `mode: saturation`, `drive: 24db`, `low_cut: 250hz`, `mix: 0.45` |
| Rough drums | `mode: hard_clip`, `drive: 20db`, `mix: 0.4` |

1. Raise `drive` until you have the distortion you want.
2. Lower `output` by as much as the sound became louder.
3. If the highs hurt, lower `tone`. If the lows are muddy, raise `low_cut`.

```soraoto example=distortion
title: "Distortion example"
tempo: 112

track Bass {
  sound: SoraotoSynth.finger_bass
  effects { Distortion { mode: saturation  drive: 24db  low_cut: 250hz  tone: 3500hz  mix: 0.45 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Bass { @8 e2 e2 _ e2 g2 e2 a2 b2 | e2 e2 _ e2 d3 b2 a2 g2 | } }
```

> [!TIP]
> Chords become muddy when you distort them strongly. Chords of only the root and the fifth stay clear.

## Presets {#presets}

::presets Distortion *

## Controls {#controls}

::parameters Distortion *
