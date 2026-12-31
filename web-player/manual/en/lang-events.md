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
| `id` | Tells the note apart. Use it as the [`key` of `rand`](lang-functions.md#random) | |

- The fields from `gate` on are `null` when the note does not have them. Find out with `$n.gate == null`. For `lane`, `voice` and `id`, see the table.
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
> `previous` of the first chord and `next` of the last one are `null`, and `null` has no fields. Check first, as in `$c.index == 0 ||`.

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
