# Standard macros

The arguments of the 12 macros that come with Soraoto, each with an example. [Change a performance with macros](macros.md) has the steps on the screen.

Write them after `|>`. Give arguments as `name: value`. You may leave out those with a default.

## Macros that change notes {#from-notes}

### Humanize {#humanize}

Varies the start and the velocity of notes a little. The same `seed` always gives the same result.

::macro Humanize
| `timing` | How far the start may move, such as `10ms` or `1/64` |
| `velocity` | How much the velocity may change, from 0 to 1 |
| `seed` | A number that decides the result. Needed when you use one of the other two |

```soraoto example=macro-humanize
title: "Humanize"
tempo: 96
track Keys { sound: SoraotoSynth.ep_keys }
section A 4 { Keys { @8 loop { [c4 e g]*8 | } } |> Humanize(timing: 12ms, velocity: 0.1, seed: 3) }
```

### Quantize {#quantize}

Moves the start of notes to the nearest line of a grid. Their length stays.

::macro Quantize
| `grid` | How fine the grid is, such as `1/16` |
| `strength` | How far to move. 1 is all the way, 0.5 is half |

```soraoto example=macro-quantize
title: "Quantize"
tempo: 100
track Lead { sound: SoraotoSynth.soft_lead }
section A 1 { Lead { free { 1.1+1/64 c4 1/8  1.2-1/64 e4 1/8  1.3+1/48 g4 1/8  1.4 c5 1/8 } } |> Quantize(grid: 1/16) }
```

### Swing {#swing}

Delays the offbeats.

::macro Swing
| `grid` | The notes that swing, usually `1/8` or `1/16` |
| `amount` | How much. 0 is straight, 1 is like triplets |

```soraoto example=macro-swing
title: "Swing"
tempo: 120
track Drums { sound: SoraotoDrums.lofi }
section A 2 { Drums { loop { @8 Kick: x...x... |  Snare: ..X...X. |  Hat: xxxxxxxx | } } |> Swing(amount: 0.7) }
```

### Transpose {#transpose}

Changes the pitch. All notes move by the same amount, whatever the key is.

::macro Transpose
| `by` | Number of semitones. `12st` is an octave up, `-5st` is five down |

```soraoto example=macro-transpose
title: "Transpose"
tempo: 108
track Lead { sound: SoraotoSynth.soft_lead }
track High { sound: SoraotoSynth.glockenspiel  gain: -8db }
section A 2 {
  Lead { @8 c4 e g e a g e d | c4:4 g4:4 | }
  High = Lead |> Transpose(12st)
}
```

### Accent {#accent}

Plays every n-th note louder.

::macro Accent
| `every` | One in how many notes |
| `amount` | What to multiply the velocity by. Below 1, the note gets softer |
| `offset` | Which note comes first. 0 is the first note |

```soraoto example=macro-accent
title: "Accent"
tempo: 112
track Arp { sound: SoraotoSynth.soft_pluck }
section A 2 { Arp { @16 !mp loop { c4 e g c5 g4 e c4 e g c5 g4 e c4 e g c5 | } } |> Accent(every: 3, amount: 1.6) }
```

## Macros that start from chords {#from-chords}

Use them after `chords`, in a section that has `chords`.

### Arpeggio {#arpeggio}

Plays the notes of a chord one by one.

::macro Arpeggio
| `rate` | Length of one note |
| `order` | The order. `up` rises, `down` falls, `up_down` goes both ways, and `as_chord` is the order of the chord. Numbers such as `"1324"` count the notes from the lowest one |
| `octave` | Octave of the lowest note |
| `octaves` | How many octaves to cover |

```soraoto example=macro-arpeggio
title: "Arpeggio"
tempo: 112
track Arp { sound: SoraotoSynth.arp_sparkle }
section A 4 { chords { C | Am | F | G | }  Arp = chords |> Arpeggio(rate: 1/16, order: up_down, octaves: 2) }
```

### BassLine {#bass-line}

Plays the low notes of the chords. Without a rhythm, it holds one note for each chord.

::macro BassLine
| `pattern` | The rhythm. `1` is the lowest note, `8` the octave above it, and `3`, `5` and `7` are the third, fifth and seventh of the chord. Signs such as `.` mean the same as in [`hits`](lang-streams.md#hits) |
| `octave` | Octave of the root. For a bass, 2 or 1 |
| `cell` | Length of one letter of the rhythm |
| `mode` | What `1` plays. For `G/B`, `chord_bass` plays B, and `root` plays G |

The rhythm starts at the beginning of the bar and repeats. Where a chord does not have a tone, another one takes its place. For example, `3` is the fourth in `Csus4`.

```soraoto example=macro-bass-line
title: "BassLine"
tempo: 100
track Bass { sound: SoraotoSynth.fretless_bass }
section A 4 { chords { C | G/B | Am7 | F | }  Bass = chords |> BassLine("1~.15~~^1") }
```

### WalkingBass {#walking-bass}

A jazz bass that walks through the root, the third, the fifth, and a note that leads to the next chord.

::macro WalkingBass
| `octave` | The octave to stay around |
| `rate` | Length of one note |

```soraoto example=macro-walking-bass
title: "WalkingBass"
tempo: 132
track Bass { sound: SoraotoSynth.upright_bass }
section A 4 { chords { Dm7 | G7 | Cmaj7 | A7 | }  Bass = chords |> WalkingBass(octave: 2) }
```

### ChordVoicing {#chord-voicing}

Lays out the notes of each chord for a keyboard, near the one before.

::macro ChordVoicing
| `range` | Pitches to use, such as `c3..c5`. A chord that does not fit sounds near it |
| `style` | The layout. `close` has no gaps, and `open` is wide, for pads. `drop2` and `drop3` put the second or third note from the top down an octave |
| `tones` | Which notes to use. `full` is all, `rootless` leaves the root to a bass, `shell` is the root, third and seventh, and `power` the root and fifth |
| `voices` | How many notes sound together. The fifth goes first |
| `bass` | Adds the lowest note of the chord in this octave |
| `voice_leading` | `smooth` moves as little as possible from the chord before. `fixed` keeps the inversion of the first chord |

```soraoto example=macro-chord-voicing
title: "ChordVoicing"
tempo: 80
track Piano { sound: SoraotoSynth.concert_grand }
section A 4 { chords { Cmaj7 | Am7 | Dm7 | G7 | }  Piano = chords |> ChordVoicing(style: drop2, bass: 2) }
```

### Rhythm {#rhythm}

Plays held chords again in a rhythm. Use it after ChordVoicing.

::macro Rhythm
| `pattern` | The rhythm. `a` is every note, `b` the lowest one and `c` the others. `.` is a rest, `~` holds, `>` is louder and `^` plays the next chord early |
| `cell` | Length of one letter of the rhythm |

The rhythm starts at the beginning of the bar and repeats. It has to fill whole bars: in 4/4 with a `cell` of `1/8`, that is 8 or 16 letters. For all about the signs, see [`hits`](lang-streams.md#hits).

```soraoto example=macro-rhythm
title: "Rhythm"
tempo: 104
track Piano { sound: SoraotoSynth.ep_keys }
section A 4 { chords { Cmaj7 | Am7 | Dm7 | G7 | }  Piano = chords |> ChordVoicing(bass: 2) |> Rhythm("b.>c~b.c^a") }
```

### GuitarVoicing {#guitar-voicing}

Chooses a shape that a guitar can play, with its strings and frets. The track needs `performance: guitar`.

::macro GuitarVoicing
| `style` | `open` uses the familiar shapes with open strings, and a chord always has the same one. `compact` uses no open strings, like barre chords: the shape can move along the neck, and stays near the one before |
| `tuning` | Pitches of the strings, from the first (thinnest) one |
| `frets` | How many frets the guitar has |
| `max_fret_span` | How many frets the hand can stretch over |

Both play the lowest note of the chord on the lowest string.

```soraoto example=macro-guitar-voicing
title: "GuitarVoicing"
tempo: 84
track Guitar { sound: SoraotoSynth.nylon_guitar  performance: guitar }
section A 4 { chords { G | D | Em | C | }  Guitar = chords |> GuitarVoicing(style: open) }
```

### GuitarStrum {#guitar-strum}

Strums the shapes of GuitarVoicing, one string after another. It always follows GuitarVoicing.

::macro GuitarStrum
| `rhythm` | The rhythm. `D` is down, `U` is up and `.` is a rest. `~` holds and `>` is louder. Without it, `D.DU.UD.` in the length of the bar |
| `cell` | Length of one letter of the rhythm |
| `spread` | Time from the first string to the last |

The rhythm starts at the beginning of the bar. The strokes stay as fast when a bar has two chords.

```soraoto example=macro-guitar-strum
title: "GuitarStrum"
tempo: 104
track Guitar { sound: SoraotoSynth.acoustic_guitar  performance: guitar }
section A 4 { chords { G | D | Em:2 D:2 | C | }  Guitar = chords |> GuitarVoicing() |> GuitarStrum("D.DUDUDU") }
```
