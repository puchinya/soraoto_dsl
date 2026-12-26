# SuperSynth

Start from the preset that is closest to the sound you want, then change a few parameters. The comment of each preset tells what it is for.

```soraoto
track Pad { sound: SuperSynth.warm_pad { filter_cutoff: 2400hz  amp_attack: 400ms } }
track Bass { sound: SuperSynth.round_bass }
track Lead { sound: SuperSynth.mono_lead { portamento: 40ms  lfo1_pitch: 8cent } }
```

## Instruments by name

| Family | Presets |
|---|---|
| Strings | `violin` `viola` `cello` `contrabass`, sections `strings_wide` `tremolo_strings` `pizzicato_strings` |
| Brass | `trumpet` `trombone` `french_horn` `tuba`, section `brass_pop` |
| Winds | `concert_flute` `piccolo` `recorder` `pan_flute` `shakuhachi` `clarinet` `oboe` `bassoon` `alto_sax` `tenor_sax` `harmonica` |
| Keys | `concert_grand` `ep_bell` `clavinet` `harpsichord` `church_organ` `celesta` `accordion` |
| Mallets | `vibraphone` `marimba` `xylophone` `glockenspiel` `music_box` `kalimba` |
| Plucked | `acoustic_guitar` `nylon_guitar` `clean_guitar` `jazz_guitar` `ukulele` `banjo` `mandolin` `koto` `shamisen` `sitar` `harp_glass` |
| Bass | `finger_bass` `picked_bass` `slap_bass` `fretless_bass` `upright_bass` |
| Voices | `choir_aah` `choir_ooh` `vocal_ah` |

Write notes in the range that the real instrument has; far outside it the sound loses its character.

## Engine models

`engine_model` decides how the sound is made. The parameters of a model begin with its prefix and do nothing in the others. A preset has already set the model, so it is seldom needed in a song.

| Model | Sound | Its parameters |
|---|---|---|
| `wavetable` | synthesizer: basses, leads, pads, effects | `osc_`, `unison_`, `sub_`, `noise_`, `fm_`, `ring_mix`, `hard_sync`, `phase_distortion`, `pulse_width` |
| `pluck` | electric guitar, bass, harp, harpsichord, banjo, koto | `pluck_` |
| `tine` | electric piano, celesta, music box | `tine_` |
| `bowed` | strings | `bow_` |
| `flute` | flute | `flute_` |
| `reed` | saxophone, clarinet, oboe, bassoon | `reed_` |
| `brass` | trumpet, trombone, horn, tuba, brass section | `brass_` |
| `vocal` | sung vowels | `vocal_` |
| `concert_grand` | grand piano | `piano_` |
| `acoustic_guitar` | acoustic guitar with steel or nylon strings | `guitar_` |

Envelopes, filter, LFOs, pan, chorus and saturation work for every model but `concert_grand` and `acoustic_guitar`. These two take their own parameters, `chorus_`, `saturation`, `output_width` and `master_gain`.

In `bowed`, `flute`, `reed`, `brass` and `vocal`:

- `unison_voices` is the number of players or singers: 1 is a soloist, 5 to 8 a section or a choir. Each has a vibrato of its own.
- `unison_detune` and `stereo_spread` set how far apart they are.
- Hard notes are brighter, not only louder.
- The pressure of a note changes brightness and loudness, except in `vocal`. The timbre of a note changes the brightness, and in `vocal` the vowel.

## Acoustic guitar

Presets: `acoustic_guitar`, `acoustic_guitar_fingerstyle`, `acoustic_guitar_bright`, `nylon_guitar`. One track is one guitar with six strings; it chooses strings and frets by itself.

- Three or more notes that start together are a stroke. Write the lowest first for a down stroke and the highest first for an up stroke. An up stroke reaches only the upper `guitar_strum_up_strings` strings.
- `technique` of a note is played: `hammer`, `pull`, `slide`, `gliss`, `bend`, `vibrato`, `mute`, `palm_mute`, `harmonic`, `dead_note`, `brush`. So are `articulation: "let_ring"`, `"staccato"` and `"accent"`.
- It has no pedals. Use `let_ring` to keep strings sounding.
- `guitar_capo` and `guitar_tuning_preset` change which strings are used, not the pitch of the song.

## Which parameter for which wish

| Wish | Change |
|---|---|
| darker, softer | lower `filter_cutoff` |
| brighter | raise `filter_cutoff`; for `wavetable` also `osc_a_position` towards 0.29 |
| shorter, plucked | short `amp_decay`, low `amp_sustain`, short `amp_release` |
| swells in | longer `amp_attack` |
| rings on | longer `amp_release` |
| fatter, wider | `unison_voices` 3 to 7 with `unison_detune` 8 to 25, `stereo_spread`, `chorus_mix` |
| more weight | `sub_level` |
| alive, moving | `lfo2_position` 0.03, `voice_drift` 3, `voice_age_motion` |
| vibrato | `lfo1_pitch` 5cent to 15cent at `lfo1_rate` 5hz |
| vibrato that grows while the note is held | `mod1_source: note_age  mod1_destination: vibrato  mod1_amount: 0.25` |
| a section instead of a soloist | `unison_voices` 5 to 8, `unison_detune` 7 to 14, `stereo_spread` 0.8 |
| a snap or squelch at the start | low `filter_cutoff`, `filter_env_amount` 0.4 to 0.8, short `filter_decay`; more `filter_resonance` squelches |
| glide between notes | `voice_mode: legato` with `portamento` 20 to 80 ms |
| dirt | `saturation`, `filter_drive` |

## Waveforms of `wavetable`

`osc_a_position` and `osc_b_position` go through eight waves and blend between them: 0 sine, 0.14 triangle, 0.29 saw, 0.43 square, 0.57 thin pulse, 0.71 vowel-like, 0.86 metallic, 1 bright and hollow.

## Routes

Four routes connect a source to a destination: `mod1_source`, `mod1_destination`, `mod1_amount`, and so on to `mod4_`. This opens the filter while a note is held:

```soraoto
track Swell { sound: SuperSynth.dark_pad { mod1_source: note_age  mod1_destination: filter_cutoff  mod1_amount: 0.3 } }
```

## Balance and cost

- Set the balance of a mix with `gain` and `pan` of the track, not with `master_gain`.
- Many unison voices, `oversample: x4` and long releases cost the most time.
