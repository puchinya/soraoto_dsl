# Chords

`chords` holds the chords of a section. It makes no sound itself. It tells `root`, `chord` and macros which chord to use.

```syntax
chords { chord chord:beats | chord | … }
```

## Example {#example}

```soraoto example=lang-chords
title: "Chords"
tempo: 90
key: Eb.major

let turn = chords { ii7 V7 | Imaj7 | }

track Bass { sound: SoraotoSynth.upright_bass }
track Keys { sound: SoraotoSynth.ep_keys  gain: -6db }

section A 6 {
  chords { Ebmaj7:3 Ebmaj7/D | Cm9 | $turn | N.C. | Eb6/9 | }
  Bass { @4 root2 _ fifth2 bass2 | root2 _ fifth2 _ | loop { root2:2 fifth2:2 | }  bar 5 { _ | } }
  Keys { voicing: open(g3)  @2 _ chord | % | % | % | _ | chord:2 | }
}
```

What you hear: slow, relaxed chords. Bar 5 is a rest without chord or sound, and the last bar brings the chord back.

## The progression {#progression}

| Form | Meaning |
|---|---|
| `C G |` | Divides the bar equally |
| `C:3 G |` | Sets the length in beats. If any chord in the bar has a `:`, those without one last one beat |
| `~` | Holds the chord before it |
| `N.C.` | No chord |
| `%`, `( … | )*2`, `loop { … }` | Repeats, as with notes |
| `$turn` | A fragment with chords |

If the beats set with `:` do not fill the bar, there is a warning. If they are too many, that is an error.

## Chord symbols {#symbols}

Write these one after another, in this order. Everything but the root is optional.

| Piece | What you can write |
|---|---|
| Root | `A` to `G`, with one `#` or `b` if needed |
| Kind | `m` (`min`), `maj`, `dim`, `aug` |
| Notes on top | `6`, `6/9`, `7`, `9`, `11`, `13`, `maj7` (`M7`), `maj9`, `maj11`, `maj13` |
| Replaced notes | `sus2`, `sus4` |
| Added or changed notes | `add2`, `add4`, `add6`, `add9`, `add11`, `add13`. `b` or `#` with `5`, `9`, `11` or `13` |
| Lowest note | `/` and a note: `C/E` |

Examples: `Cm7b5`, `C7sus4`, `F#m7`, `C7#9`, `CmM7`, `Bbmaj7/D`

## Chords by degree {#degrees}

If the song has a `key`, chords can also be written by their degree in it. What can follow is the same as in the table above.

| Form | Meaning |
|---|---|
| `I` `ii` `V7` | Roman numerals. Small letters are minor |
| `bVII` | The seventh degree, a semitone lower. `#` is a semitone higher |
| `V/vi` | The fifth degree seen from the chord on the sixth |
| `1` `6m` `57` | Digits. The first one is the degree, so `57` is a seventh chord on the fifth |

## Notes from the chords {#tones}

In the place of a pitch, these words take it from the chord at the start of the note.

| Word | Note |
|---|---|
| `root` | The root |
| `third`, `fifth`, `seventh`, `ninth` | The third, fifth, seventh or ninth, above the root |
| `bass` | The lowest note, such as the `B` in `G/B`. It is the root, or lies below it |
| `chord` | All notes of the chord |

- The number in `root2` is the octave of the root. `fifth2` is the fifth above the root in octave 2. Later ones can leave it out, as with notes. `chord` takes no number.
- If the chord does not have the note, or has two of them such as `b9` and `#9`, that is an error.
- These words cannot be used where there is no chord.
- If the chord changes while the note sounds, its pitch stays.

## How chord is laid out {#voicing}

Write `voicing` inside the part.

| Form | Layout |
|---|---|
| `voicing: close(c4)` | All notes as close together as possible, from C4 up. This is used if nothing is written |
| `voicing: open(c4)` | Like `close`, with the second note from the bottom an octave higher. With fewer than three notes, the same as `close` |

Neither adds the lowest note, such as the `E` in `C/E`. To move as little as possible from chord to chord, use the macro [`ChordVoicing`](standard-macros.md#chord-voicing).

## Related pages {#related}

- [How to write chords](dsl-chords.md): if this is your first time
- [Macros that turn chords into notes](standard-macros.md#from-chords): what can follow `chords |>`
- [Built-in functions](lang-functions.md#chords): find the notes of a chord in a macro
