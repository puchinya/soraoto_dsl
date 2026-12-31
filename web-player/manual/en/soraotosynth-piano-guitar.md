# Piano and guitar controls of SoraotoSynth

The controls that only the grand piano and the acoustic guitar have. Both work out how the strings and the body vibrate.

## Grand piano (concert_grand) {#piano}

The preset is `concert_grand`. To play one piano from two tracks, one for each hand, [share the sound](tracks.md#share).

::parameters SoraotoSynth piano_*

## Acoustic guitar (acoustic_guitar) {#guitar}

The presets are `acoustic_guitar`, `acoustic_guitar_fingerstyle`, `acoustic_guitar_bright` and `nylon_guitar`. One track is one guitar with six strings.

- The instrument chooses the strings and frets.
- Three or more notes that start together become a strum: down when you write them from low to high, up when from high to low.
- With **Instrument** in the **Track settings** set to guitar, you can choose how each note is played.

### Guitar and strings {#guitar-body}

::parameters SoraotoSynth guitar_model guitar_body_* guitar_string_* guitar_inharmonicity guitar_sympathetic_level guitar_polarization_coupling

### Playing {#guitar-playing}

::parameters SoraotoSynth guitar_pick_* guitar_finger_mix guitar_palm_mute_depth guitar_fret_buzz guitar_squeak_level guitar_pitch_glide guitar_vibrato_*

### Tuning {#guitar-tuning}

::parameters SoraotoSynth guitar_tuning_* guitar_capo

### Strums {#guitar-strum}

::parameters SoraotoSynth guitar_strum_* guitar_chord_change_gap

### Microphones and room {#guitar-room}

::parameters SoraotoSynth guitar_mic_blend guitar_stereo_width guitar_room_* guitar_gain
