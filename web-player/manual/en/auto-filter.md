# AutoFilter

A filter that moves by itself. Opened by how hard you play, it is a wah. Moved slowly, it is a filter sweep.

![The card of the AutoFilter](../figures/en/device-auto-filter.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| A wah on a guitar | `mode: bandpass`, `frequency: 400hz`, `lfo_amount: 0st`, `envelope_amount: 30st` |
| A pad that opens and closes slowly | `rate: 0.08hz`, `frequency: 1200hz`, `lfo_amount: 30st` |
| A pulsing synth bass | `cycle: 1/8`, `frequency: 500hz`, `resonance: 0.5`, `lfo_amount: 26st` |

1. Set how far it moves by itself with `lfo_amount`, and with the level with `envelope_amount`. Set the one that you do not use to 0.
2. If the wah does not open on soft notes, raise `sensitivity`.
3. For a sharper sound, raise `resonance`.

```soraoto example=auto-filter
title: "AutoFilter example"
tempo: 104

track Guitar {
  sound: SoraotoSynth.clean_guitar
  effects { AutoFilter { mode: bandpass  frequency: 400hz  resonance: 0.5  lfo_amount: 0st  envelope_amount: 30st } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Guitar { @8 a3 c4 e4 a4 g4 e4 c4 d4 | a3 c4 e4 a4 c5 a4 g4 e4 | } }
```

For one movement in one part of the song, use [automation](automation.md) of `frequency`.

## Presets {#presets}

::presets AutoFilter *

## Controls {#controls}

::parameters AutoFilter *
