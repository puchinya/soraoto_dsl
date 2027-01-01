# DeEsser

An effect that softens only sharp highs, such as the s in a voice. It also helps with harsh hats.

![The card of the DeEsser](../figures/en/device-de-esser.webp)

## When to use it {#use}

1. Switch `listen` on and set `frequency` to where the sharp sound is clearest. Try 5 to 7 kHz for low voices and 7 to 9 kHz for high ones.
2. Switch `listen` off again.
3. Lower `threshold` until the s sounds are soft.
4. If the voice begins to lisp, bring `reduction` closer to 0 or raise `threshold`.

```soraoto example=de-esser
title: "DeEsser example"
tempo: 96

track Drums {
  sound: SoraotoDrums.studio
  effects { DeEsser { frequency: 8khz  threshold: -30db  reduction: -6db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....x.......x... |  Hat: x.x.x.x.x.x.x.x. | } } }
```

Keep `range` at `split` in most cases, so that only the highs are turned down. Compression brings out s sounds, so put the DeEsser after it.

## Presets {#presets}

::presets DeEsser *

## Controls {#controls}

::parameters DeEsser *
