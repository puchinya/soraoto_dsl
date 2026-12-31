# Common controls of SoraotoSynth

The controls that most models share: envelopes, filter, movement and width.

With `concert_grand`, `acoustic_guitar` and the other [instruments built string by string](soraotosynth-strings.md), only `master_gain`, `saturation`, `output_width` and the chorus work. The piano pedals work with `concert_grand`, too. With `electric_guitar` and `electric_bass`, `filter_mode`, `filter_cutoff` and `filter_resonance` work as well.

## Volume and model {#output}

::parameters SoraotoSynth engine_model master_gain voice_gain pan output_width saturation

## Volume over a note {#envelope}

How the volume moves from the start of a note to its end. It rises in the attack, falls in the decay, holds the sustain, and fades in the release after the key goes up.

::parameters SoraotoSynth amp_* retrigger

## Filter {#filter}

The filter takes away highs or lows to set the brightness. It has an envelope of its own.

::parameters SoraotoSynth filter_* keytrack velocity_to_filter pressure_to_filter stereo_filter

## Modulation {#lfo}

An LFO moves a value up and down at a steady speed. Use the first for vibrato and wah, and the second to move the waveform.

::parameters SoraotoSynth lfo1_* lfo2_*

## Copies of a note {#unison}

::parameters SoraotoSynth unison_* stereo_spread

## Differences between notes {#variation}

These change each note a little, so that no two are the same.

::parameters SoraotoSynth voice_drift voice_lfo_spread voice_age_motion voice_timbre_spread voice_pan_spread

## Chorus {#chorus}

::parameters SoraotoSynth chorus_*

## Playing and pedals {#playing}

::parameters SoraotoSynth voice_mode note_priority legato_retrigger portamento sustain_pedal sostenuto_pedal

## Routes {#routes}

A route says what moves what, and how much. There are four. The controls that begin with `mod2_`, `mod3_` and `mod4_` do the same as those of `mod1_`. Only the default destinations differ: `filter_cutoff`, `amplitude` and `pan`, in that order.

::parameters SoraotoSynth mod1_*

In this song, the sound gets brighter for as long as a note lasts.

```soraoto example=soraotosynth-route
title: "Slowly brighter"
tempo: 80

track Swell {
  sound: SoraotoSynth.dark_pad { mod1_source: note_age  mod1_destination: filter_cutoff  mod1_amount: 0.3 }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 { Swell { @1 [c3 g c4 e] | ~ | [f3 a c4 f] | ~ | } }
```

## Load {#load}

If the sound breaks up, use fewer voices or lower these controls.

::parameters SoraotoSynth oversample polyphony_limit dynamic_voice_limit adaptive_quality cpu_budget
