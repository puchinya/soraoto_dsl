# Controls of each SuperSynth model

The controls of the wavetable, and of the seven models for strings, winds and voices. They do nothing while another model is chosen.

## Wavetable {#wavetable}

Two oscillators, a sub and noise are mixed. As you move the position, one waveform turns smoothly into the next.

::parameters SuperSynth osc_* sub_* noise_* pulse_width phase_random timbre_to_position

### Metallic and sharp sounds {#fm}

::parameters SuperSynth fm_* ring_mix hard_sync sync_ratio phase_distortion

## Plucked strings (pluck) {#pluck}

::parameters SuperSynth pluck_*

## Struck metal (tine) {#tine}

::parameters SuperSynth tine_*

## Bowed strings (bowed) {#bowed}

`unison_voices` is the number of players: 1 for a solo, 5 to 8 for a section.

::parameters SuperSynth bow_*

## Flute (flute) {#flute}

::parameters SuperSynth flute_*

## Reed (reed) {#reed}

::parameters SuperSynth reed_*

## Brass (brass) {#brass}

::parameters SuperSynth brass_*

## Voice (vocal) {#vocal}

This voice sings only vowels. For words, use a singing voice of the [sound server](sound-server.md).

::parameters SuperSynth vocal_*
