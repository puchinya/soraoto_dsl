# Arrangement

`arrangement` sets the order in which sections play. A song can have one.

```syntax
arrangement { Name Name*times Name(key: semitones, lyrics: number) }
```

## Example {#example}

```soraoto example=lang-arrangement
title: "Arrangement"
tempo: 120
key: C.major

track Lead { sound: SoraotoSynth.pulse_lead  gain: -8db }
track Drums { sound: SoraotoDrums.pop }

section Verse 1 {
  Lead { @4 c4 e g e | }
  Drums { Kick: x.......x....... | }
}
section Chorus 1 {
  Lead { @8 c5 g4 e5 c5 g5 e5 c5 g4 | }
  Drums { Kick: x...x...x...x... |  Snare: ....X.......X... | }
}
arrangement { Verse*2 Chorus Verse Chorus(key: +2)*2 }
```

What you hear: the quiet Verse twice, the busy Chorus once, then Verse once. The last Chorus plays twice, a whole tone (2 semitones) higher.

## Forms {#forms}

| Form | Meaning |
|---|---|
| `Verse` | Plays once |
| `Verse*2` | Plays twice in a row. A whole number from 1 |
| `Chorus(key: +2)` | 2 semitones higher. A whole number from −24 to 24 |
| `Verse(lyrics: 2)` | With the [second verse](lang-lyrics.md#verses) of the lyrics |
| `Chorus(key: +2, lyrics: 2)*2` | All together. The number of times comes last |

The number of times follows the name or the `)` without a blank. The `( )` takes only `key` and `lyrics`.

## What moves with the key {#key}

| Moves | Stays |
|---|---|
| Pitches, chords and the key | Drums |
| Fret numbers of guitar and bass | Settings of instruments and effects |

If a fret goes beyond what the instrument can play, that is an error.

## Without an arrangement {#omitted}

Without `arrangement`, each section plays once, in the order of the text. With one, a section that is not in it is silent, and there is a warning.

A song can play up to 10,000 sections in all.

## Related pages {#related}

- [Sections](lang-section.md): what to put in order
- [Put sections in order](sections.md#order): how to do it on the screen
