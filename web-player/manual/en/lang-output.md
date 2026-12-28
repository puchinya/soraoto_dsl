# Settings for export

`render` has the settings for a WAV file, and `export midi` those for a MIDI file. Both are optional.

```syntax
render Name { item: value … }
export midi { item: value … }
```

## Example {#example}

```soraoto example=lang-output
title: "Settings for export"
tempo: 100
key: C.major

track Lead { sound: SuperSynth.soft_lead }
track Bass { sound: SuperSynth.finger_bass }

render Main { format: wav  sample_rate: 44.1khz  bit_depth: 16bit  normalize: true  tail_limit: 5s }
export midi { tracks: [Lead]  ppq: 480  mpe: off }

section A 2 {
  Lead { @4 c5 e5 g5 e5 | c5:4 | }
  Bass { @2 c2 g2 | c2:2 | }
}
```

What you hear: the sound is the same. Only the exported files change.

## `render` {#render}

| Item | Value | Without it |
|---|---|---|
| `format` | Only `wav` | `wav` |
| `sample_rate` | Such as `44.1khz` | That of [the song](lang-song.md) |
| `bit_depth` | `16bit`, `24bit` or `32bit` | That of the song |
| `normalize` | `true` turns the whole song down only if it would distort. It never turns a soft song up | `false` |
| `tail_limit` | How long to wait for the last sounds to fade, such as `5s` | `10s` |
| `tracks` | A list of tracks to write, such as `[Lead, Bass]`. `group`, `bus` and `instrument` work, too | The whole song |
| `dither_seed` | A number for the very quiet noise that is added at a lower bit depth. A whole number from 0 | `0` |
| `deterministic_dsp` | `true` or `false` | `false` |

- A song can have several `render` with different names. **Export WAV** in the app uses the first one.
- The app writes a WAV of the whole song with 16 or 24 bits and 8 to 192 kHz. With `32bit` or `tracks`, it cannot export.
- `tail_limit` is a limit. A longer one does not make the file longer when the sounds have faded before.
- `dither_seed` and `deterministic_dsp` do not change what the app exports.
- How to set the rate and others on the screen is in [Export an audio file](export-audio.md).

## `export midi` {#midi}

| Item | Value | Without it |
|---|---|---|
| `tracks` | A list of tracks to write | All tracks with notes |
| `ppq` | Into how many parts a quarter note is divided. 96 to 32767 | `960` |
| `mpe` | Whether notes with their own pitch movement get channels of their own: `off`, `on` or `auto` | `auto` |

`auto` does this only for tracks that need it. With `off`, a song in which single notes have their own pitch, pressure or timbre cannot be exported.

## Related pages {#related}

- [Export an audio file](export-audio.md)
- [Export MIDI for other software](export-midi.md)
