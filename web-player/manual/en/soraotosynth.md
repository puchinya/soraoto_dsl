# SoraotoSynth

The standard instrument for everything with a pitch, from synthesizers to acoustic instruments.

![The card of SoraotoSynth](../figures/en/device-soraotosynth.webp)

## How to use it {#use}

1. Choose the [preset](soraotosynth-presets.md) closest to the sound you want.
2. Listen, and change two or three controls.

In the source, write the name of the preset and only the controls that you change.

```soraoto example=soraotosynth
title: "SoraotoSynth example"
tempo: 96
key: C.major

track Pad { sound: SoraotoSynth.warm_pad { filter_cutoff: 2400hz  amp_attack: 400ms }  gain: -12db }
track Bass { sound: SoraotoSynth.round_bass  gain: -8db }
track Lead { sound: SoraotoSynth.mono_lead { portamento: 40ms  lfo1_pitch: 8cent }  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { C | Am | F | G | }
  Pad = chords |> ChordVoicing(style: open)
  Bass { loop { @8 root2:3 root root:2 fifth:2 | } }
  Lead { @8 e5:3 d5 c5:2 g4:2 | a4:3 c5 e5:4 | f5:3 e5 d5:2 c5:2 | d5:6 _:2 | }
}
```

```soraoto
track Lead { sound: SoraotoSynth.mono_lead { portamento: 40ms  lfo1_pitch: 8cent }  gain: -10db }
```

The preset follows the `.` after `SoraotoSynth`, and the controls go in `{ }`. Controls that you do not write keep the value of the preset.

## Start from what you want {#wishes}

| What you want | Control to change |
|---|---|
| Darker and softer | Lower `filter_cutoff` |
| Brighter | Raise `filter_cutoff`. With the wavetable model, move `osc_a_position` toward 0.29 |
| Short and plucked | Short `amp_decay` and `amp_release`, low `amp_sustain` |
| A soft start | A longer `amp_attack` |
| A longer tail | A longer `amp_release` |
| Thick and wide | `unison_voices` 3 to 7, `unison_detune` 8 to 25, and more `chorus_mix` |
| More weight in the bass | Raise `sub_level` |
| Some movement | `lfo2_position` 0.03 and `voice_drift` about 3 |
| Vibrato | `lfo1_pitch` 5 to 15 cents and `lfo1_rate` 5 Hz |
| A section instead of a solo | `unison_voices` 5 to 8, `unison_detune` 7 to 14, `stereo_spread` 0.8 |
| A squelch at the start of notes | A low `filter_cutoff`, `filter_env_amount` 0.4 to 0.8 and a short `filter_decay` |
| Slides between notes | `voice_mode` at `legato` and `portamento` 20 to 80 ms |
| Distortion | Raise `saturation` or `filter_drive` |

## The 18 models {#models}

A model is a way to make sound. The preset chooses the right one, so you rarely need to think about it. The start of the name of a control tells which model it works with.

| Model | Good for | Controls begin with |
|---|---|---|
| `wavetable` | Electronic basses, leads and pads | `osc_`, `sub_`, `noise_`, `fm_` |
| `pluck` | Harps, harpsichords, koto | `pluck_` |
| `tine` | Electric pianos, bells | `tine_` |
| `bowed` | Strings | `bow_` |
| `flute` | Flutes | `flute_` |
| `reed` | Saxophones, clarinets, oboes | `reed_` |
| `brass` | Brass | `brass_` |
| `vocal` | Voices on a vowel | `vocal_` |
| `concert_grand` | Grand piano | `piano_` |
| `acoustic_guitar` | Acoustic guitar | `guitar_` |
| `electric_guitar` | Electric guitar | `electric_guitar_` |
| `electric_bass` | Electric bass | `electric_bass_` |
| `acoustic_bass` | Acoustic bass guitar with frets | `acoustic_bass_` |
| `upright_bass` | Upright bass, plucked | `upright_bass_` |
| `ukulele` | Ukulele | `ukulele_` |
| `mandolin` | Mandolin | `mandolin_` |
| `twelve_string` | Twelve-string guitar | `twelve_string_` |
| `banjo` | Banjo | `banjo_` |

## All controls {#controls}

The defaults in the tables are for SoraotoSynth without a preset. A preset has values of its own.

- [Common controls](soraotosynth-controls.md): envelopes, filter, movement, width and playing
- [Controls of each model](soraotosynth-models.md): waveforms, and the tone of each instrument
- [Piano and guitar controls](soraotosynth-piano-guitar.md): the grand piano and the acoustic guitar
- [Guitar and bass controls](soraotosynth-strings.md): electric guitar, basses, ukulele, mandolin, twelve-string guitar and banjo

> [!TIP]
> Set the volume in the mix with the track, not with `master_gain`. The tone stays the same, and the mix is easier to change later.
