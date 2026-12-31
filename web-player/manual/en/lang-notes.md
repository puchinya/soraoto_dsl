# Notes

All rules for writing the pitch, length, velocity and marks of a note.

```syntax
pitch:length mark !velocity { item: value } *times
```

In a song, they follow each other in this order without blanks, as in `c4:2>!0.9{ gate: 0.5 }*2`. Everything but the pitch is optional.

## Example {#example}

```soraoto example=lang-notes
title: "Notes"
tempo: 96
key: C.major

track Lead { sound: SoraotoSynth.soft_lead }

section A 5 {
  Lead {
    @8 !mf
    c4 d e:2 g:1.5 f:0.5 e:2 |
    @16(5:4) c4 d e f g @8t a4 b c5 @4 g4 e |
    [c4 e g]:4 ~:2 _:2 |
    @4 g4' a4> g4!pp a4!0.9 |
    % |
  }
}
```

What you hear: bar 2 has five notes in one beat and three in the next. Bar 3 holds a chord for three beats. Bars 4 and 5 have a short, a loud, a very soft and a loud note.

## Pitch {#pitch}

- The names of the notes are the small letters `c d e f g a b`.
- `#` raises a note by a semitone, and `b` lowers it. `##` and `bb` are two semitones.
- The whole number after it is the octave, from −1. `c4` is middle C, and `a4` has the pitch in `tuning`.

Without an octave, the note uses this number.

| Place | Number |
|---|---|
| The first note of a bar | It cannot be left out |
| Later notes | That of the note written before |
| Later notes in a stack | That of the note before it in the stack |
| The note after a stack | That of the first note in the stack |

`_`, `~` and `chord` in between do not change the number. The nearest pitch is not looked for: in `b4 c`, the `c` is `c4`.

## Notes from the chords {#tones}

In the place of a pitch, you can also write a word such as `root2` or `chord`, whose [pitch comes from the chords](lang-chords.md#tones).

## Stacks {#stack}

`[c4 e g]` plays its notes together. The length, mark, velocity and `{ }` come once, after the `]`, and hold for all notes. A pitch cannot be in it twice.

## Rests and held notes {#rest}

| Form | Meaning |
|---|---|
| `_` | A rest. The note before it ends there |
| `~` | Holds the note or stack before it without playing it again. It can go on into the next bar |

Both can have a length, as in `_:2`. A bar with only a `_` or `~` is filled by it without a length. A `~` cannot follow a rest or begin a part.

## The unit of length {#unit}

`@` sets how long one step is.

| Form | One step |
|---|---|
| `@4`, `@8`, `@16` | A quarter, eighth or sixteenth note. Any whole number from 1 |
| `@8d` | Dotted: 1.5 times as long |
| `@8t` | Triplet: two thirds as long |
| `@16(5:4)` | Five notes in the time of four sixteenths |

| Place | Where it holds |
|---|---|
| Before the first bar | All bars in the `{ }` |
| Inside a bar | Up to the next `@` or the end of the bar |

Every bar begins with the unit written before the first bar. Without one, it is `@4` for notes and `@16` for drums.

## Length {#duration}

`c4:2` is two steps long. Decimals such as `:1.5` and fractions such as `:1/3` work, too. Without a length, a note has one step.

## Bars {#bars}

A `|` ends a bar. The time signature of the place sets how long the bar is.

- If it is too short, the rest is silent, and there is a warning.
- If it is too long, that is an error.
- A bar with only `%` is the same as the bar before. `%*3` stands for three bars.
- `( … | … | )*4` plays the bars inside four times. The `)` needs a `|` before it.

When `%` or `( )*4` repeats `root` or `chord`, the pitches follow the chords of the new place.

## Velocity {#strength}

After a `!`, write a number from 0 to 1 or one of these signs.

| Sign | Number |
|---|---|
| `pp` | 0.2 |
| `p` | 0.35 |
| `mp` | 0.5 |
| `mf` | 0.65 |
| `f` | 0.85 |
| `ff` | 1 |

The velocity of a note is the first one found in this order.

1. The `!` of the note
2. [`Lead.dynamics`](lang-automation.md#dynamics)
3. The `!` before the first bar
4. `mf`

This is the velocity at the start of the note. Unlike the volume in `gain`, it can change the color of the sound as well.

## Marks {#marks}

| Mark | Meaning |
|---|---|
| `>` | Accent. 1.15 times as strong, up to 1 |
| `'` | Staccato. Sounds for half of its length. If the note has a `gate`, that value counts |

A note can have one mark. Other ways of playing go into the [items of a note](lang-attributes.md).

## Times {#times}

`c4*4` plays the same note four times in a row. `c4:2*4` is four notes of two steps each.

## Related pages {#related}

- [How a part is built](lang-parts.md): the `{ }` around the notes
- [Items of a note](lang-attributes.md): the `{ }` after a note
- [Drums](lang-drums.md): rows of drums
