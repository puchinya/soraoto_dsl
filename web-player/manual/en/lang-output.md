# Settings for export

`render` has the settings for audio files, and `export midi` those for a MIDI file. Both are optional.

```syntax
render Name { item: value … }
export midi { item: value … }
```

## Example {#example}

```soraoto example=lang-output
title: "Settings for export"
tempo: 100
key: C.major

track Lead { sound: SoraotoSynth.soft_lead }
track Bass { sound: SoraotoSynth.finger_bass }

render Main { format: wav  sample_rate: 44.1khz  bit_depth: 16bit  normalize: overload_only  tail_limit: 5s }
render Stems { tracks: [Lead, Bass]  format: flac  tap: pre_fader }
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
| `format` | The kind of file: `wav`, `flac` or `wavpack`. All sound the same, and `flac` and `wavpack` are smaller | `wav` |
| `sample_rate` | Such as `44.1khz` | That of [the song](lang-song.md) |
| `bit_depth` | `16bit`, `24bit` or `32bit`. With `flac`, `16bit` or `24bit` | That of the song |
| `normalize` | `off` changes nothing. `overload_only` turns the whole song down only if it would distort. `on` turns it up or down until the loudest point is at −1 dBFS | `off` |
| `dither` | `tpdf` hides the distortion of a lower bit depth under a very quiet noise. `none` adds nothing | `tpdf` |
| `tail_limit` | How long to wait for the last sounds to fade, such as `5s` | `10s` |
| `tracks` | A list of tracks to write one by one, such as `[Lead, Bass]`. `group`, `bus` and `instrument` work, too | The whole song in one file |
| `tap` | Where the sound of `tracks` is taken. `post_fader` is behind volume and pan, `pre_fader` behind the effects, and `pre_effects` before them. It needs `tracks` | `post_fader` |
| `dither_seed` | A number that decides the noise of the dithering. The same number always gives the same noise. A whole number from 0 | `0` |
| `deterministic_dsp` | `true` allows only plugins that always make the same sound | `false` |

- A song can have several `render` with different names. The first one without `tracks` decides what is selected when you open **Export audio** in the app.
- The first one with `tracks` decides what is selected when you open **Export tracks as audio**. See [Export the tracks one by one](export-audio.md#stems).
- `32bit` is floating point. It does not cut what is over 0 dBFS, and has no dithering. `format: flac` with `bit_depth: 32bit` is an error, also when the `32bit` comes from the song.
- The app writes 8 to 192 kHz.
- `format` cannot be Opus. Choose it on the export screen.
- `tail_limit` is a limit. A longer one does not make the file longer when the sounds have faded before.
- `dither` does nothing when you export Opus.
- A song with `deterministic_dsp: true` cannot be exported if it uses a plugin that may sound different each time. All instruments and effects that come with soraoto work.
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
