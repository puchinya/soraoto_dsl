# Settings of the song

Twelve settings that hold for the whole song. Write each of them once, outside everything else.

```syntax
title: "Name of the song"
artist: "text"
composer: "text"
genre: "text"
copyright: "text"
comment: "text"
tempo: number
meter: number/number
key: Note.scale
tuning: frequency
sample_rate: frequency
bit_depth: bits
```

## Example {#example}

```soraoto example=lang-song
title: "Settings of the song"
composer: "Name"
tempo: 88
meter: 6/8
key: D.dorian
tuning: 442hz

track Harp { sound: SoraotoSynth.nylon_guitar }

section A 4 {
  chords { i | IV | i | IV | }
  Harp { voicing: open(d3)  @8 loop { chord fifth4 third4 root4 third4 fifth4 | } }
}
```

What you hear: gentle broken chords in 6/8. Everything is a little higher than usual.

## All settings {#settings}

| Setting | Value | Without it |
|---|---|---|
| `title` | The name of the song, as a text | None |
| `artist`, `composer`, `genre`, `copyright`, `comment` | Texts about the song | None |
| `tempo` | Quarter notes per minute. More than 0 | `120` |
| `meter` | The time signature. The lower number is 1, 2, 4, 8, 16, 32 or 64 | `4/4` |
| `key` | The key and its scale | None |
| `tuning` | The frequency of A4 | `440hz` |
| `sample_rate` | Values per second in exported audio | `48khz` |
| `bit_depth` | How fine each value in exported audio is: `16bit`, `24bit` or `32bit` | `24bit` |

- The settings from `title` to `comment` do not change the sound. [FLAC, WavPack and Opus files](export-audio.md#info) can carry them. A MIDI file has only `title` and `copyright`. Each holds up to 8,000 bytes of UTF-8.
- `tempo` can also be written `tempo: 88bpm`. It counts quarter notes in 6/8, too.
- `tempo` and `meter` can change [in a section](lang-section.md#time).
- A song has one `key`. To move to another key, write `Chorus(key: +2)` in the [arrangement](lang-arrangement.md).
- [`render`](lang-output.md) can set other values for exported audio.

## Keys and scales {#keys}

In `key`, the note is a capital letter: `C.major`, `F#.minor`, `Bb.dorian`.

| Scale | Semitones from its first note |
|---|---|
| `major` | 0 2 4 5 7 9 11 |
| `minor`, `natural_minor` | 0 2 3 5 7 8 10 |
| `harmonic_minor` | 0 2 3 5 7 8 11 |
| `melodic_minor` | 0 2 3 5 7 9 11 |
| `dorian` | 0 2 3 5 7 9 10 |
| `phrygian` | 0 1 3 5 7 8 10 |
| `lydian` | 0 2 4 6 7 9 11 |
| `mixolydian` | 0 2 4 5 7 9 10 |
| `locrian` | 0 1 3 5 6 8 10 |
| `major_pentatonic` | 0 2 4 7 9 |
| `minor_pentatonic` | 0 3 5 7 10 |
| `chromatic` | All 12 notes |

The key does not change the pitch of a note: `c4` is C4 in every key. It is used for these.

- To turn [chords by degree](lang-chords.md#degrees), such as `V` or `5`, into real chords
- To find a note of the scale with the function [`degree`](lang-functions.md#chords)
- To show the notes of the scale in the piano roll

## Related pages {#related}

- [Set the tempo, time signature and key](song-settings.md): how to change them on the screen
- [Sections](lang-section.md): changes along the way
