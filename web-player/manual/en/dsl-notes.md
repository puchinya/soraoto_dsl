# How to write notes

Pitch, length, velocity and the way of playing are short signs.

## Example {#example}

```soraoto example=dsl-notes
title: "How to write notes"
tempo: 100
key: C.major

track Lead { sound: SoraotoSynth.soft_lead  gain: -8db }
track Keys { sound: SoraotoSynth.ep_keys  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Lead {
    @8 !mf
    c4 e g:2 a g e:2 |
    f4:3 e d:2!f _:2 |
    @8t c4 d e @8 g4>  a' g:2 ~:2 |
    @4 [c4 e g]:4 |
  }
  Keys {
    voice Top { @2 e4 g | f4 d | e4 g | e4:2 | }
    voice Low { @1 c3 | d3 | g3 | c3 | }
  }
}
```

What you hear: a melody of short and long notes. The third bar starts with a triplet, followed by an accented note and a short one. It ends on a chord.

## Pitch {#pitch}

- The names of the notes are `c d e f g a b`. `#` raises a note by a semitone, and `b` lowers it. `bb3` is B flat in octave 3.
- The number is the octave. `c4` is middle C on a piano.
- The first note of a bar needs a number. After that you may leave it out, and the note has the number of the one before.

> [!CAUTION]
> A note without a number is not the nearest one. In `b4 c`, the `c` is `c4`, not `c5`.

## Length {#length}

```soraoto
f4:3 e d:2!f _:2 |
```

| How to write it | Meaning |
|---|---|
| `@8` | From here on, one unit is an eighth note. `@4` is a quarter, `@16` a sixteenth |
| `@8d` | A dotted eighth |
| `@8t` | An eighth-note triplet |
| `@16(5:4)` | Five in the time of four sixteenths |
| `c4:3` | Three units long. `:1.5` and `:1/3` work, too |
| `_` | A rest. `_:2` is two units |
| `~` | Holds the note before. It can cross into the next bar |

An `@` before the first bar is for all bars. Inside a bar, it lasts until the end of that bar. Without any, the unit is `@4`.

## Velocity {#strength}

After `!`, write a sign or a number from 0 to 1. `d4!f` is for that note only, and `!mf` before the first bar is for all notes.

| Sign | `pp` | `p` | `mp` | `mf` | `f` | `ff` |
|---|---|---|---|---|---|---|
| Number | 0.2 | 0.35 | 0.5 | 0.65 | 0.85 | 1 |

## Chords and voices {#chord}

```soraoto
@4 [c4 e g]:4 |
```

Notes in `[ ]` sound together. For melodies that move on their own, write each in `voice Name { }`. When you use `voice`, put all bars inside a `voice`.

## Ways of playing {#marks}

| How to write it | Meaning |
|---|---|
| `c4>` | Accent. A little louder |
| `c4'` | Staccato. Half as long |
| `c4*4` | The same note four times |
| `c4{ gate: 0.8 }` | Sounds for 80% of its length. Above 1, it overlaps the next note |
| `c4{ grace: d4 }` | A short note right before it |
| `c4{ pitch_curve: curve { 0st -> 2st } }` | Rises by two semitones while it lasts |

To combine them, write the length, the sign, the velocity, the `{ }` and the number of times in this order, without spaces.

## Notes off the beat {#free}

`free { 1.1 c4 1/4  2.3+1/32 e4 1/8 }` gives each note its own place and length. `2.3+1/32` is a thirty-second after beat 3 of bar 2.

## Notes before and after a section {#pickup}

- `pickup { @8 g4 a b }` plays right before the section.
- `~:2` after the line that ends the last bar holds the last note into the next section.

## All the rules {#reference}

- [Notes](lang-notes.md)
- [How a part is built](lang-parts.md)
- [Items of a note](lang-attributes.md)
