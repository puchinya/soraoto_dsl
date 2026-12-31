# How to write chords

Write the chords in one place, and let the bass and the backing follow them.

## Example {#example}

```soraoto example=dsl-chords
title: "How to write chords"
tempo: 92
key: C.major

track Bass { sound: SoraotoSynth.upright_bass  gain: -6db }
track Keys { sound: SoraotoSynth.ep_keys  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Cmaj7 | Am7:3 Am7/G | Dm7 G7 | C6 | }
  Bass { loop { @8 root2:3 root fifth:2 root:2 | } }
  Keys { voicing: close(e3)  loop { @4 _ chord _ chord | } }
}
```

What you hear: the bass plays roots and fifths, and the electric piano plays a chord on beats 2 and 4.

`chords` alone makes no sound. When you change one, every track that follows it changes.

## The progression {#progression}

```soraoto
chords { Cmaj7 | Am7:3 Am7/G | Dm7 G7 | C6 | }
```

- Chords side by side share the bar equally.
- `:3` is three beats. In a bar with one such length, a chord without a length has one beat.
- `~` holds the chord before, and `%` repeats the bar before.
- `N.C.` is a place without a chord.

## Chord symbols {#symbols}

| Kind | How to write it |
|---|---|
| Triads | `C`, `Cm`, `Cdim`, `Caug`, `Csus2`, `Csus4` |
| Four notes | `C7`, `Cmaj7`, `Cm7`, `CmM7`, `C6`, `Cm7b5`, `C7sus4` |
| Added notes | `Cadd9`, `C6/9`, `C7#9` |
| Another bass | `C/E`, `G/B` |
| Roman numerals | `I`, `vi`, `V/vi`. The song needs a `key` |
| Numbers | `1`, `6m`. The song needs a `key` |

Sharps and flats look like `F#m7` and `Bbmaj7`.

## Follow the chords {#follow}

Write these words instead of notes. The chord at the start of the note sets the pitch.

| Word | Note |
|---|---|
| `root` | The root |
| `third`, `fifth` | The third and the fifth |
| `seventh`, `ninth` | The seventh and the ninth. An error if the chord has none |
| `bass` | The lowest note: B for `G/B` |
| `chord` | All notes of the chord |

The number in `root2` is the octave of the root. `chord` takes no number. Its place comes from `voicing`.

- `close(c4)`: the notes close together, from C4 up. This is the default.
- `open(c3)`: wider, with the second note from below an octave higher.

## Make a part from the chords {#generate}

Send them to a [macro](standard-macros.md#from-chords), as in `Keys = chords |> PianoVoicing(range: c3..c5)`. It works out how the chords connect, or how a guitar can play them.

## All the rules {#reference}

- [Chords](lang-chords.md)
