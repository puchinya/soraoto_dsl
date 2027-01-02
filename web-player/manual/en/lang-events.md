# Fields of notes and chords

What you can take out inside a macro, as in `$n.pitch`. You can change those marked “Yes” with `with`.

## Example {#example}

```soraoto example=lang-events
title: "Fields of notes and chords"
tempo: 100
key: G.major

macro Shorten($input: Notes) -> Notes {
  return $input |> map |$n| { if $n.pitch >= g4 { $n with { duration: $n.duration / 2  pan: 0.4 } } else { $n } }
}
macro Changes($input: Chords) -> Notes {
  return $input |> filter |$c| { $c.index == 0 || $c.symbol != $c.previous.symbol } |> BassRoot(octave: 2)
}

track Keys { sound: SoraotoSynth.ep_keys }
track Bass { sound: SoraotoSynth.finger_bass }
section A 4 {
  chords { G G | C | C | D | }
  Keys { @4 loop { d4 g4 b4 g4 | } } |> Shorten()
  Bass = chords |> Changes()
}
```

What you hear: the notes from G4 up are short, and a little to the right. The bass plays only where the chord changes.

## Notes {#note}

| Field | Content | Can change |
|---|---|---|
| `time` | The start, as a length from the start of the section | Yes |
| `duration` | The length | Yes |
| `end` | The end: `time` plus `duration` | |
| `pitch` | The pitch. `null` for drums | Yes |
| `velocity` | The velocity, 0 to 1 | Yes |
| `articulation` | The name of the articulation. `'` is `staccato`, `>` is `accent`. `null` without one | Yes |
| `gate` | How much of the written length sounds. Above 0, up to 2 | Yes |
| `expression` | Expression, 0 to 1 | Yes |
| `pressure` | Pressure, 0 to 1 | Yes |
| `timbre` | Timbre, 0 to 1 | Yes |
| `pan` | −1 is left, 1 is right | Yes |
| `lane` | The kind of drum, such as `Kick`. `null` for other notes | |
| `voice` | The name of the voice. `""` without one | |
| `string`, `fret`, `technique` | The string, the fret and the technique, for guitars and others | |
| `chord` | The chord that a macro made the note from. `null` without one | |
| `degree` | Which tone of `chord` it is. The root is 1. `null` if the chord does not have it | |
| `id` | Tells the note apart. Use it as the [`key` of `rand`](lang-functions.md#random) | |

- The fields from `gate` on are `null` when the note does not have them. Find out with `$n.gate == null`. For `lane`, `voice` and `id`, see the table.
- Notes that a standard macro makes from chords have `chord` and `degree`, too. When you change the pitch, `degree` changes with it.
- Compare names as they are, as in `$n.lane == Hat`.
- `expression`, `pressure` and `timbre` change the sound only if the instrument knows them.
- `'` and `>` have changed the length and the velocity before the macro gets the note. Changing `articulation` later leaves both as they are.

## Chords {#chord}

| Field | Content | Can change |
|---|---|---|
| `time` | The start | Yes |
| `duration` | The length | Yes |
| `end` | The end | |
| `chord` | The chord itself | |
| `symbol` | The symbol as written, such as `"Am7"` | |
| `root`, `bass` | The root, and the lowest tone | |
| `pitch_class_mask` | Which tones are in the chord, as one whole number | |
| `previous`, `next` | The chord before and after. `null` without one | |
| `index` | The number in the progression, from 0 | |
| `id` | Tells the chord apart | |

From `previous`, `next` and `chord`, you can take `symbol`, `root`, `bass` and `pitch_class_mask`, as in `$c.next.symbol`.

> [!CAUTION]
> `previous` of the first chord is `null`, and `null` has no fields. Check first, as in `$c.index == 0 ||`.

`next` of the last chord of a section is the first chord of the section that plays next. It is `null` when there is no next section, or when that does not start with a chord, so check with `$c.next == null`. In a macro on `chords { }` or on a fragment, it is always `null`.

## Tones of a chord {#tone}

The fields of each item in the list from [`tones`](lang-functions.md#chords).

| Field | Content |
|---|---|
| `degree` | The degree. The root is 1, the third is 3 |
| `alteration` | How far it is from the tone of the major scale. −1 for a minor third |
| `semitones` | Semitones from the root, such as `4st` |
| `pitch_class` | The tone without an octave |

## Hits {#hit}

What [`hits`](lang-streams.md#hits) makes, each time a letter sounds.

| Field | Content |
|---|---|
| `letter` | The letter of the rhythm, such as `"a"` |
| `time`, `duration`, `end` | The start, the length and the end |
| `accent` | `true` with a `>` |
| `items` | A stream of the chords or notes to play |
| `index` | The number, from 0 |

## Fields of a shape {#shape}

The fields of each item in the list from [`fingerings`](lang-functions.md#fingerings).

| Field | Content |
|---|---|
| `frets` | A list of the frets from the first string on. 0 for an open string, `null` for a silent one |
| `low`, `high` | The lowest and the highest fret that is pressed. 0 if none is |
| `muted` | How many strings are silent |
| `sum` | All frets added up |

## Fields of a group {#window}

The groups that [`window`](lang-streams.md#window) and [`group_by_time`](lang-streams.md#group-by-time) make.

| Field | Content |
|---|---|
| `items` | A stream of what is in the group. You can go on with `$w.items |> map …` |
| `index` | The number of the group, from 0 |
| `start`, `end` | Where the group starts and ends |

## Ranges {#range}

A range such as `c3..c5` has its two ends in `start` and `end`.

## Related pages {#related}

- [Expressions and operators](lang-expressions.md#with): how to write `with`
- [Stream operators](lang-streams.md): steps that use the fields
