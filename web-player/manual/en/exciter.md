# Exciter

An effect that makes new overtones from the highs and adds them, so that a dull sound becomes clear. Unlike an EQ it can add highs that were never there.

![The card of the Exciter](../figures/en/device-exciter.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| Bring a voice forward | `frequency: 3khz`, `drive: 16db`, `harmonics: 0.15` |
| Add only air | `mode: tape`, `frequency: 7500hz`, `harmonics: 0.12` |
| Sharper snares and hats | `frequency: 3500hz`, `drive: 22db`, `harmonics: 0.22` |

1. Raise `harmonics` until you clearly hear the effect.
2. Set from where up it works with `frequency`.
3. Lower `harmonics` again until it is only a little better than without.

```soraoto example=exciter
title: "Exciter example"
tempo: 92

track Guitar {
  sound: SoraotoSynth.acoustic_guitar
  effects { Exciter { frequency: 4khz  drive: 18db  harmonics: 0.2 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Guitar { @8 a2 e3 a3 c4 e4 c4 a3 e3 | f2 c3 f3 a3 c4 a3 f3 c3 | } }
```

Too much of it tires the ears. If the s sounds of a voice get sharp, put a [DeEsser](de-esser.md) after it.

## Presets {#presets}

::presets Exciter *

## Controls {#controls}

::parameters Exciter *
