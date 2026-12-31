# Guitar and bass controls of SoraotoSynth

The controls of eight instruments that are built string by string. They do nothing while another model is chosen.

- One track is one instrument. It chooses the strings and frets.
- With all but the basses, three or more notes that start together become a strum. Its speed and reach are set with the [controls for strums](soraotosynth-piano-guitar.md#guitar-strum) of the acoustic guitar.
- To choose how each note is played, set **Instrument** in the **Track settings** to guitar, or to bass for a bass. For the ukulele, the mandolin and the banjo, choose guitar and [write their tuning in the source](lang-performance.md#guitar).

## Electric guitar (electric_guitar) {#electric-guitar}

The presets are `clean_guitar`, `driven_guitar` and `jazz_guitar`. It has no amplifier. For the sound of a real one, put [AmpSimulator](amp-simulator.md) after it.

::parameters SoraotoSynth electric_guitar_*

## Electric bass (electric_bass) {#electric-bass}

The presets are `finger_bass`, `picked_bass`, `slap_bass` and `fretless_bass`. Slap the whole track with `electric_bass_slap`, or single notes with the techniques `slap` and `pop`.

::parameters SoraotoSynth electric_bass_*

## Acoustic bass guitar (acoustic_bass) {#acoustic-bass}

The preset is `acoustic_bass`.

::parameters SoraotoSynth acoustic_bass_*

## Upright bass (upright_bass) {#upright-bass}

The preset is `upright_bass`. It is plucked. For bowed notes, use the preset `contrabass`.

::parameters SoraotoSynth upright_bass_*

## Ukulele (ukulele) {#ukulele}

The preset is `ukulele`.

::parameters SoraotoSynth ukulele_*

## Mandolin (mandolin) {#mandolin}

The preset is `mandolin`. For a tremolo on long notes, set `mandolin_tremolo_rate` to about 12.

::parameters SoraotoSynth mandolin_*

## Twelve-string guitar (twelve_string) {#twelve-string}

The preset is `twelve_string_guitar`.

::parameters SoraotoSynth twelve_string_*

## Banjo (banjo) {#banjo}

The presets are `banjo`, `open_back_banjo` and `tenor_banjo`.

::parameters SoraotoSynth banjo_*
