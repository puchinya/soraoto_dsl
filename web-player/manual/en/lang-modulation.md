# Modulation

`modulate` moves a control of an instrument or an effect with an LFO, a wave that repeats.

```syntax
modulate { sound.control: amount { lfo: shape  rate: speed  phase: position  seed: number } }
modulate { effects.Effect.control: amount { … } }
```

## Example {#example}

```soraoto example=lang-modulation
title: "Modulation"
tempo: 110
key: C.minor

track Pad {
  sound: SuperSynth.analog_pad { filter_cutoff: 1.2khz }
  modulate { sound.filter_cutoff: 800hz { lfo: triangle  rate: 1/2 } }
}
track Lead {
  sound: SuperSynth.pulse_lead { filter_cutoff: 2khz }
  gain: -14db
  modulate { sound.filter_cutoff: 1.5khz { lfo: sample_hold  rate: 1/16  seed: 4 } }
}

section A 4 {
  chords { Cm | Ab | Eb | Bb | }
  Pad = chords |> PadVoicing(range: c3..c5)
  Lead { @4 loop { c5:2 g4 eb5 | } }
}
```

What you hear: every two beats, the pad gets brighter and darker. The lead changes its brightness at random on every sixteenth note.

## Amount {#amount}

The amount is how far the value goes up and down from where it is, in the unit of the control. At 1.2 kHz with `800hz`, it moves between 400 Hz and 2 kHz. It never leaves the range of the control.

It starts from the value in `sound` or from the [automation](lang-automation.md). If a control has several lines in `modulate`, their movements add up.

## Items of the LFO {#lfo}

| Item | Value | Without it |
|---|---|---|
| `lfo` | The name of the [shape](lang-modulation.md#shapes) | Cannot be left out |
| `rate` | The length of a cycle: `1/8` is every eighth note, `4hz` is four per second | Cannot be left out |
| `phase` | Where the wave starts, 0 to 1 | `0` |
| `seed` | A whole number that chooses the random values. `sample_hold` needs it | |

The wave is counted from the start of the song. The same place always has the same value, even if you start in the middle.

## Shapes {#shapes}

| Name | Movement |
|---|---|
| `sine` | Up and down smoothly |
| `triangle` | Up and down in straight lines |
| `saw` | Up in a straight line, then down at once |
| `square` | Back and forth between low and high |
| `sample_hold` | A random value for each cycle |

## What it can move {#limits}

- After `effects.` comes the name of an effect on the track, as in `modulate { effects.Delay.mix: 0.2 { lfo: sine  rate: 1/2 } }`. Two effects of the same name are an error.
- Only controls that have values in between. Those with `true` and `false`, or with choices, cannot be moved.
- Volume and position cannot be moved with `modulate`. Repeat an [automation](lang-automation.md), or use the LFO controls of the instrument.
- An LFO is the only source.

## Related pages {#related}

- [SuperSynth controls](supersynth-controls.md): the LFO and envelopes inside the instrument
- [Instruments and effects](lang-devices.md): names of controls
