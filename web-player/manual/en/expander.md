# Expander

An effect that makes quiet sounds even quieter. It is more natural than a noise gate and does not cut the sound off.

![The card of the Expander](../figures/en/device-expander.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| A little less noise between the notes of a voice or guitar | `threshold: -45db`, `ratio: 1.7`, `knee: 12db`, `reduction: -12db` |
| Less room between drum hits | `threshold: -28db`, `ratio: 2.5`, `reduction: -20db`, `release: 120ms` |
| More life in a flat loop | `threshold: -15db`, `ratio: 1.5`, `knee: 12db`, `reduction: -10db` |

1. Set `threshold` a little above the sound that you want to lower.
2. Set how strongly it turns down with `ratio`.
3. If it is too much, bring `reduction` closer to 0.

```soraoto example=expander
title: "Expander example"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { Expander { threshold: -28db  ratio: 2.5  reduction: -20db  release: 120ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

For complete silence, use the [NoiseGate](noise-gate.md).

## Presets {#presets}

::presets Expander *

## Controls {#controls}

::parameters Expander *
