# Standard macros

The arguments of the 12 macros that come with soraoto, each with an example. [Change a performance with macros](macros.md) has the steps on the screen.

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
| `order` | The order. `up` rises, `down` falls, `up_down` goes both ways, and `as_chord` is the order of the chord |
| `octave` | Octave of the lowest note |
| `octaves` | How many octaves to cover |

```soraoto example=macro-arpeggio
title: "Arpeggio"
tempo: 112
track Arp { sound: SoraotoSynth.arp_sparkle }
section A 4 { chords { C | Am | F | G | }  Arp = chords |> Arpeggio(rate: 1/16, order: up_down, octaves: 2) }
```

### BassRoot {#bass-root}

Holds one low note for each chord.

::macro BassRoot
| `octave` | Octave of the root. For a bass, 2 or 1 |
| `mode` | For `G/B`, `chord_bass` plays B, and `root` plays G |

```soraoto example=macro-bass-root
title: "BassRoot"
tempo: 90
track Bass { sound: SoraotoSynth.fretless_bass }
section A 4 { chords { C | G/B | Am | F | }  Bass = chords |> BassRoot(octave: 2) }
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

### PianoVoicing {#piano-voicing}

Chooses the notes of each chord so that the fingers move little from the one before.

::macro PianoVoicing
| `range` | The pitches to use, such as `c3..c5` |
| `voices` | How many notes sound together |
| `voice_leading` | How the chords connect. `smooth` moves as little as possible from the chord before. `fixed` keeps the inversion: the lowest note stays on the same degree as in the first chord |

```soraoto example=macro-piano-voicing
title: "PianoVoicing"
tempo: 80
track Piano { sound: SoraotoSynth.concert_grand }
section A 4 { chords { Cmaj7 | Am7 | Dm7 | G7 | }  Piano = chords |> PianoVoicing(range: c3..c5) }
```

### PadVoicing {#pad-voicing}

The same notes as PianoVoicing, a little softer. Good for long pads.

::macro PadVoicing
| `range` | The pitches to use |
| `voices` | How many notes sound together |
| `voice_leading` | How the chords connect. `smooth` moves as little as possible from the chord before. `fixed` keeps the inversion: the lowest note stays on the same degree as in the first chord |

```soraoto example=macro-pad-voicing
title: "PadVoicing"
tempo: 72
track Pad { sound: SoraotoSynth.warm_pad }
section A 4 { chords { Am | F | C | G | }  Pad = chords |> PadVoicing(range: c3..c5, voices: 5) }
```

### GuitarVoicing {#guitar-voicing}

Chooses a shape that a guitar can play, with its strings and frets. The track needs `performance: guitar`.

::macro GuitarVoicing
| `style` | `open` uses low positions with open strings. `compact` uses no open strings, like barre chords: the bass is on the lowest string, and the shape can move along the neck |
| `tuning` | Pitches of the strings, from the first (thinnest) one |
| `frets` | How many frets the guitar has |
| `max_fret_span` | How many frets the hand can stretch over |

```soraoto example=macro-guitar-voicing
title: "GuitarVoicing"
tempo: 84
track Guitar { sound: SoraotoSynth.nylon_guitar  performance: guitar }
section A 4 { chords { G | D | Em | C | }  Guitar = chords |> GuitarVoicing(style: open) }
```

### GuitarStrum {#guitar-strum}

Strums the shapes of GuitarVoicing, one string after another. It always follows GuitarVoicing.

::macro GuitarStrum
| `style` | `pop8` is the rhythm `D.DU.UD.`, and `custom` is the one in `rhythm` |
| `rhythm` | `D` is down, `U` is up and `.` is a rest. The letters share the length of the chord equally |
| `spread` | Time from the first string to the last |

```soraoto example=macro-guitar-strum
title: "GuitarStrum"
tempo: 104
track Guitar { sound: SoraotoSynth.acoustic_guitar  performance: guitar }
section A 4 { chords { G | D | Em | C | }  Guitar = chords |> GuitarVoicing() |> GuitarStrum(style: custom, rhythm: "D.DUDUDU") }
```
