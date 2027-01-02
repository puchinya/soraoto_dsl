# Modulation

`modulate` moves a control of an instrument or an effect. Choose an [LFO](lang-modulation.md#lfo), a wave that repeats, or an [envelope](lang-modulation.md#envelope), which follows the notes.

```syntax
modulate { sound.control: amount { lfo: shape  rate: speed  phase: position  seed: number } }
modulate { sound.control: amount { envelope { attack: time  decay: time  sustain: share  release: time  trigger: mode } } }
modulate { effects.Effect.control: amount { … } }
```

## Example {#example}

```soraoto example=lang-modulation
title: "Modulation"
tempo: 110
key: C.minor

track Pad {
  sound: SoraotoSynth.analog_pad { filter_cutoff: 1.2khz }
  modulate { sound.filter_cutoff: 800hz { lfo: triangle  rate: 1/2 } }
}
track Bass {
  sound: SoraotoSynth.mono_lead { filter_cutoff: 200hz }
  gain: -10db
  modulate { sound.filter_cutoff: 2khz { envelope { attack: 5ms  decay: 180ms  sustain: 0.1  release: 100ms } } }
}
track Lead {
  sound: SoraotoSynth.pulse_lead { filter_cutoff: 2khz }
  gain: -14db
  modulate { sound.filter_cutoff: 1.5khz { lfo: sample_hold  rate: 1/16  seed: 4 } }
}

section A 4 {
  chords { Cm | Ab | Eb | Bb | }
  Pad = chords |> ChordVoicing(style: open)
  Bass { @8 [c2 ab1 eb2 bb1] | }
  Lead { @4 loop { c5:2 g4 eb5 | } }
}
```

What you hear: every two beats, the pad gets brighter and darker. The lead changes its brightness at random on every sixteenth note. The bass starts each note bright and quickly gets darker.

## Amount {#amount}

The amount is how far the value moves from where it is, in the unit of the control. An LFO goes both up and down, an envelope only one way. At 1.2 kHz with `800hz`, an LFO moves between 400 Hz and 2 kHz, and an envelope between 1.2 kHz and 2 kHz. With an amount below 0, such as `-800hz`, an envelope moves down. It never leaves the range of the control.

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

## Items of the envelope {#envelope}

An envelope follows the notes, from none of the amount to all of it.

| Item | Value | Without it |
|---|---|---|
| `attack` | The time from the start of a note to the whole amount, such as `10ms` or `0.5s` | Cannot be left out |
| `decay` | The time from there down to `sustain` | Cannot be left out |
| `sustain` | The share of the amount while the note is held, 0 to 1 | Cannot be left out |
| `release` | The time back to the value without the envelope, after all notes have ended | Cannot be left out |
| `trigger` | The notes that start the `attack`: `multi` is every note, `single` only a note that begins while no other sounds | `multi` |

- There is one envelope for the whole track. A note that starts while another sounds, or during the `release`, starts the `attack` again from where the envelope is.
- With `trigger: single`, legato playing does not start the `attack` again. The envelope goes on through notes that overlap, and through notes without a gap, such as `c4 d4`. After a gap, such as a rest, the next note starts the `attack`. Use it to open a filter only on the first note of a connected melody.
- A chord starts it once. The `release` begins when the last note ends.
- On a [shared instrument](lang-channels.md#shared), the notes of all its tracks move it.
- On a track without notes, a `group`, a `bus` or the `master` it is an error. On the screen, you therefore cannot delete the last note of a track that has an envelope. Remove the envelope first.
- What you play live, on a keyboard for example, does not move it. The notes of the song do.

## On the screen {#screen}

1. Choose a track and find **Modulation** in **Track settings**.
2. Choose a control in **Control to modulate**. It starts with an LFO.
3. For an envelope, choose **Envelope** in **Modulation source**. The track needs notes first.
4. Set how far it moves in **Amount**, and how in **Attack**, **Decay**, **Sustain** and **Release**.
5. To keep legato notes from starting the `attack` again, choose **Single** in **Trigger mode**. It begins with **Multi**, where every note starts it.

## What it can move {#limits}

- After `effects.` comes the name of an effect on the track, as in `modulate { effects.Delay.mix: 0.2 { lfo: sine  rate: 1/2 } }`. Two effects of the same name are an error.
- Only controls that have values in between. Those with `true` and `false`, or with choices, cannot be moved.
- Volume and position cannot be moved with `modulate`. Repeat an [automation](lang-automation.md), or use the LFO controls of the instrument.

## Related pages {#related}

- [SoraotoSynth controls](soraotosynth-controls.md): the LFO and envelopes inside the instrument
- [Instruments and effects](lang-devices.md): names of controls
