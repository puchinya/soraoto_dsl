# How to write the form of a song

A song in Soraoto DSL is a list of song settings, tracks, sections and an arrangement. Look at the whole first, then at the parts.

## The whole {#form}

```soraoto example=dsl-song
title: "The form of a song"
tempo: 112
meter: 4/4
key: G.major

track Drums { sound: SoraotoDrums.pop  gain: -4db }
track Bass { sound: SoraotoSynth.finger_bass  gain: -8db }
track Keys { sound: SoraotoSynth.ep_keys  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section Verse 4 {
  chords { G | Em | C | D | }
  Drums { loop { Kick: x.......x....... |  Snare: ....x.......x... | } }
  Bass { loop { @8 root2:4 root2:4 | } }
  Keys = chords |> PianoVoicing(range: c3..c5)
}

section Chorus = Verse {
  Drums { loop { Kick: x...x...x...x... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } }
}

arrangement { Verse Chorus*2 Verse Chorus(key: +2) }
```

What you hear: after a quiet Verse, the Chorus with more kick and hi-hat plays twice. The last Chorus is a whole tone (two semitones) higher.

The order in the source is up to you. You may use a track or a section and define it further down.

## Song settings {#settings}

| How to write it | Meaning | If left out |
|---|---|---|
| `title: "My song"` | Title | None |
| `artist: "Name"` | The artist. `composer`, `genre`, `copyright` and `comment` are written in the same way | None |
| `tempo: 112` | Beats per minute | 120 |
| `meter: 6/8` | Meter | `4/4` |
| `key: G.major` | Key and scale | None |
| `tuning: 442hz` | Pitch of A4 | 440 Hz |
| `sample_rate: 48khz` | Sample rate of exported audio | 48 kHz |
| `bit_depth: 24bit` | Bit depth of exported audio | 24 bit |

## Sections {#sections}

Inside `section Name Bars { }`, write the names of tracks and what they play.

```soraoto
Bass { loop { @8 root2:4 root2:4 | } }
```

- Without a number of bars, the section is as long as its longest part.
- `tempo: 90` or `meter: 3/4` inside a section is only for that section.
- If a part is shorter than the section, the rest is silent.

### A section like another {#variant}

`section Chorus = Verse { }` copies Verse and replaces only what you write in it. An empty part such as `Keys { }` makes that track silent.

## Arrangement {#arrangement}

```soraoto
arrangement { Verse Chorus*2 Verse Chorus(key: +2) }
```

| How to write it | Meaning |
|---|---|
| `Chorus*2` | Twice in a row |
| `Chorus(key: +2)` | Two semitones higher. Drums do not change |
| `Verse(lyrics: 2)` | With the words of verse 2 |

Without `arrangement`, each section plays once, in the order you wrote them.

## Exported audio {#render}

With `render Main { sample_rate: 44.1khz  bit_depth: 16bit }`, an exported file has values other than those of the song.

## Comments and spaces {#comments}

Text from `//` to the end of the line, and between `/*` and `*/`, is a note to yourself and makes no sound. Add spaces and new lines as you like, but not inside a note such as `c4:2`.

## All the rules {#reference}

- [Settings of the song](lang-song.md)
- [Sections](lang-section.md)
- [Arrangement](lang-arrangement.md)
