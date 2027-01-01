# Bitcrusher

An effect that lowers the resolution of the sound on purpose, for the rough tone of old samplers and game consoles.

![The card of the Bitcrusher](../figures/en/device-bitcrusher.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| The grain of an eighties sampler | `bits: 12`, `sample_rate: 26khz`, `drive: 3db` |
| Leads and basses like a game console | `bits: 6`, `sample_rate: 11khz` |
| A fill or break that falls apart | `bits: 3`, `sample_rate: 2500hz`, `output: -6db` |
| A little dirt beside the original | `bits: 7`, `sample_rate: 9khz`, `mix: 0.35` |

1. Lower `sample_rate` for more metallic tones.
2. Lower `bits` for more grain.

```soraoto example=bitcrusher
title: "Bitcrusher example"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { Bitcrusher { bits: 8  sample_rate: 11khz  drive: 3db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

With few `bits`, quiet sounds disappear. To keep them, raise `drive` or lower `mix`.

## Presets {#presets}

::presets Bitcrusher *

## Controls {#controls}

::parameters Bitcrusher *
