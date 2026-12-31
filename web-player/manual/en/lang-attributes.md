# Items of a note

A `{ }` after a note, a stack or `chord` changes how that one note sounds.

```syntax
c4:2{ item: value  item: value }
```

## Example {#example}

```soraoto example=lang-attributes
title: "Items of a note"
tempo: 84
key: E.minor

let sway = curve { 0st -> 0.4st:2 0.4st -> -0.4st:2 -0.4st -> 0st }

track Lead { sound: SoraotoSynth.violin }

section A 3 {
  Lead {
    @4 e4{ gate: 0.4 } g4{ gate: 0.4 } b4:2{ pitch_curve: $sway } |
    a4{ grace: [f#4, g4] } g4{ articulation: legato } f#4:2{ pitch_curve: curve { -2st -> 0st 0st:3 } } |
    e4:4{ expression: 0.5 } |
  }
}
```

What you hear: two short notes, then a long one that sways. Bar 2 begins with quick ornaments, and its last note slides up from below.

## Items for every instrument {#common}

| Item | Value | Meaning |
|---|---|---|
| `gate` | Above 0, up to 2 | How much of its length the note sounds. 1 if not written |
| `articulation` | `staccato`, `legato`, `tenuto`, `accent`, or a text | The name of a way to play. The sound changes if the instrument knows it |
| `grace` | `d4` or `[c4, d4]` | Short notes right before it |
| `pitch_curve` | `curve { … }`, or a fragment of it | How the pitch moves while it sounds. For the guitar family, use `bend_curve` |
| `pan` | −1 to 1 | Position between left and right |
| `expression` | 0 to 1 | Expression. Changes the loudness |
| `pressure` | 0 to 1 | How hard the key is held |
| `timbre` | 0 to 1 | Color of the sound |

- `gate` does not move the next note. Above 1, the note overlaps the next one.
- `articulation: staccato` only gives a name. To halve the length as well, use the mark `'`.
- `expression`, `pressure` and `timbre` change the sound only if the instrument supports them.

## Ornaments {#grace}

The notes in `grace` sound right before the main note, which keeps its place and length. Each lasts a thirty-second note or a quarter of the main note, whichever is shorter. Its velocity is 0.8 times that of the main note.

## Movement of the pitch {#curve}

```soraoto
let sway = curve { 0st -> 0.4st:2 0.4st -> -0.4st:2 -0.4st -> 0st }
```

- Values are the distance from the written pitch in semitones, such as `2st`.
- The movement takes the whole length of the note. Numbers such as `:2` set the share of each piece.
- `|` and `@` cannot be used.
- `ease_in` and the like can be added, as in any other [movement of a value](lang-automation.md#curves).

## Items for certain instruments {#families}

Items such as `string`, `technique` and `breath` work when the track has a [`performance`](lang-performance.md).

## Related pages {#related}

- [Notes](lang-notes.md): what comes before the `{ }`
- [Fields of notes and chords](lang-events.md): read and change the values in a macro
