# Ways to play each instrument

`performance` sets the kind of instrument (its family). Notes can then have items for strings, bow, breath and so on.

```syntax
track Name { sound: Instrument  performance: family { item: value } }
```

## Example {#example}

```soraoto example=lang-performance
title: "Ways to play"
tempo: 100
key: A.minor

track Guitar { sound: SoraotoSynth.clean_guitar  performance: guitar { frets: 22 } }
track Bass { sound: SoraotoSynth.slap_bass  performance: bass { default_technique: slap } }
track Piano { sound: SoraotoSynth.concert_grand  gain: -4db }

section A 4 {
  Guitar { @8 loop { a3{ string: 3 fret: 2 } c4{ technique: hammer } d4 e4{ technique: slide } a4:2{ bend_curve: curve { 0st -> 2st ease_out 2st } } _:2 | } }
  Bass { @8 loop { a1 _ a2{ technique: pop } _ g1 _ g2{ technique: pop } _ | } }
  Piano { @1 [a2 e3 a3 c4] | [f2 c3 f3 a3] | [c3 g3 c4 e4] | [e2 b2 e3 g#3] | }
  Piano.sustain { @8 1:7 0 | %*3 | }
}
```

What you hear: the guitar plays joined notes, then bends the last one up a whole tone. The bass goes back and forth between low notes and high, popped ones. The pedal joins the piano chords.

## Rules {#rules}

- Without `performance`, a track with lyrics is `vocal`, and any other is `note`. The name of the instrument does not decide it.
- A `note` track can use only the [items for every instrument](lang-attributes.md#common).
- Items marked under "Can change" can also be written in a section as `TrackName.item { … }`, like any other [movement of a value](lang-automation.md#curves). If a note has the same item, that of the note counts.
- The sound changes only for items that the instrument supports. For the standard ones, see [What changes the sound](lang-performance.md#sound).

## What changes the sound {#sound}

| Instrument | What changes its sound |
|---|---|
| SoraotoSynth | `technique` of guitar and bass, `articulation`, movements of the pitch, and the pedals `sustain` and `sostenuto` |
| SoraotoDrums | Open and closed for `Hat` and the like |

The kind and range of the other items are still checked. If a standard instrument does not know a way to play, there can be a warning. [Plugins that you add](plugins.md) may support more.

## Pedals {#pedals}

These can be written in a section for a track of any family. The value is from 0 to 1. For the standard instruments, the pedal is down from 0.5 up.

| Item | Meaning |
|---|---|
| `Piano.sustain` | Holds the sound of released keys |
| `Piano.sostenuto` | Holds only the keys that were down when the pedal was pressed |
| `Piano.una_corda` | The soft pedal |
| `Piano.half_pedal` | How far the pedal is half pressed |

## Guitar: `guitar` {#guitar}

| Setting | Value | Without it |
|---|---|---|
| `tuning` | The pitches of the open strings, from string 1 (the highest) | `[e4, b3, g3, d3, a2, e2]` |
| `frets` | The number of frets, from 1 | `24` |

| Item of a note | Value |
|---|---|
| `string` | The number of the string. The highest one is 1 |
| `fret` | The number of the fret. An open string is 0 |
| `technique` | `normal`, `hammer`, `pull`, `slide`, `bend`, `vibrato`, `mute`, `palm_mute`, `harmonic`, `dead_note` |
| `bend_curve` | How the pitch moves: `curve { 0st -> 2st }` |

Without them, `string` and `fret` are chosen for you. If you write both and they do not give the written pitch, that is an error. So is a pitch that no string can play.

## Bass: `bass` {#bass}

| Setting | Value | Without it |
|---|---|---|
| `tuning` | The pitches of the open strings, from string 1 | `[g2, d2, a1, e1]` |
| `frets` | The number of frets | `24` |
| `default_technique` | The usual way to play: `finger`, `pick`, `slap` or `pop` | `finger` |

The items of a note are `string`, `fret` and `technique`. `technique` can be `finger`, `pick`, `slap`, `pop`, `mute`, `harmonic` or `slide`.

## Strings with a bow: `bowed_string` {#bowed}

| Setting | Value | Without it |
|---|---|---|
| `tuning` | The pitches of the open strings, from string 1 | Cannot be left out |
| `max_position` | The highest position | `12` |

| Item of a note | Value | Can change |
|---|---|---|
| `string`, `position` | The numbers of the string and position | |
| `finger` | The number of the finger, 0 to 4 | |
| `bow_direction` | `up`, `down`, `none` | |
| `bow_pressure`, `bow_speed` | Pressure and speed of the bow, 0 to 1 | Yes |
| `vibrato` | Depth of the vibrato, 0 to 1 | Yes |

## Wind instruments: `wind` {#wind}

| Item of a note | Value | Can change |
|---|---|---|
| `breath` | Amount of breath, 0 to 1 | Yes |
| `growl`, `flutter` | Amount of growl and flutter tongue, 0 to 1 | Yes |
| `tonguing` | How the tongue starts the note: `none`, `soft`, `normal`, `hard`, `double`, `triple` | |

## Piano: `piano` {#piano}

The items of a note are `finger` (1 to 5) and four with the same names as the [pedals](lang-performance.md#pedals). A pedal on a note is recorded for that note only. To hold sounds, use `Piano.sustain`.

## Voice: `vocal` {#vocal}

| Setting | Value | Without it |
|---|---|---|
| `language` | A language such as `"en-US"` | `"und"`, not set |
| `phoneme_alphabet` | The kind of signs for pronunciation | None |
| `phoneme_generation` | What the pronunciation is made from: `none`, `text`, `reading` | `none` |

| Item of a note | Value | Can change |
|---|---|---|
| `lyric` | The words of the note, as a text | |
| `reading` | How to read them, as a text | |
| `phoneme_offsets` | How far each phoneme begins from its usual place, in order: `[-30ms, 10ms]`. Negative is earlier, and `0ms` does not move it. Each from -10s to 10s, at most 64 | |
| `breath` | Amount of breath, 0 to 1 | Yes |
| `vibrato` | Depth of the vibrato, 0 to 1 | Yes |

Words are usually written together in [`Vocal.lyrics`](lang-lyrics.md).

If `phoneme_offsets` has one value more than the note has phonemes, the last value moves the end of the last phoneme. It works only when a rest follows. The instrument decides how many phonemes there are and in which order. [The screen](lyrics.md#phonemes) shows them. With an instrument whose phonemes cannot move, there is a warning and the sound stays the same.

## Organ: `organ` {#organ}

| Item of a note | Value | Can change |
|---|---|---|
| `manual` | The name of the keyboard, as a text | Yes |
| `stops` | The names of the stops to use: `["8", "4"]` | |

Two more items can change in a section: `Organ.expression` (the volume pedal, 0 to 1) and `Organ.stop.Name` (`true` or `false`).

## Accordion: `accordion` {#accordion}

| Item of a note | Value | Can change |
|---|---|---|
| `manual` | `right`, `left_bass`, `left_chord` | |
| `bellows_direction` | `push`, `pull`, `unspecified` | Yes |
| `bellows_pressure` | Pressure of the bellows, 0 to 1 | Yes |

## Harp: `harp` {#harp}

Its setting is `range`, the pitches it can play: `c1..g7`.

| Item of a note | Value |
|---|---|
| `string_index` | The number of the string |
| `technique` | `normal`, `harmonic`, `pres_de_la_table`, `etouffe`, `gliss` |

Pedals are written `Harp.pedal.F: sharp`. Each of the seven from `C` to `B` can be `flat`, `natural` or `sharp`.

## Pedal steel: `pedal_steel` {#pedal-steel}

Its settings are `tuning`, which cannot be left out, and the lists of names `pedals` and `knee_levers`.

| Item of a note | Value |
|---|---|
| `string`, `fret` | The numbers of the string and fret |
| `active_pedals`, `active_knee_levers` | The names of the pedals and levers in use: `["A", "B"]` |

`Steel.pedal.Name` and `Steel.knee.Name` can change in a section. They are `true` or `false`.

## Related pages {#related}

- [Items of a note](lang-attributes.md): those for every instrument
- [Automation](lang-automation.md): how to write a movement
