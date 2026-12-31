# How a part is built

A part is what one track plays in one section. Its `{ }` holds bars and the forms below.

```syntax
TrackName { @unit !velocity bar | bar | … }
```

## Example {#example}

```soraoto example=lang-parts
title: "How a part is built"
tempo: 108
key: A.minor

track Piano { sound: SoraotoSynth.concert_grand }
track Lead { sound: SoraotoSynth.soft_lead  gain: -4db }

section A 4 {
  Piano {
    voice Right { @8 loop { a4 c5 e5 c5 a4 c5 e5 c5 | }  bar 4 { @4 b4 d5 e5:2 | } }
    voice Left { @1 a2 | f2 | c3 | e3 | }
  }
  Lead {
    @2 _ | _ | e5 c5 | b4 _ |
  }
}
section B 2 {
  Piano { @1 [a2 e3 a3 c4] | ~ | }
  Lead {
    pickup { @8 e5 g5 }
    @2 a5:2 | ~ |
    free { 1.3+1/32 e5 1/8 !0.4  2.1 c5 1/4 !0.3 }
  }
}
```

What you hear: in A, the right hand repeats one figure and changes only in bar 4. Right before B, Lead plays two notes that lead to a long one. Two soft notes sound over it.

## Forms you can use {#items}

| Form | Meaning |
|---|---|
| `loop { … }` | [Repeats](lang-parts.md#loop) up to the end of the section |
| `bar 4 { … }`, `bar 3..4 { … }` | [Replaces](lang-parts.md#bar) only the given bars |
| `pickup { … }` | Plays [right before](lang-parts.md#pickup) the section |
| `voice Name { … }` | Splits the part into [voices](lang-parts.md#voice) that move on their own |
| `free { … }` | Places [notes off the grid](lang-parts.md#free) |
| `audio { … }` | Plays [audio files](lang-audio.md), only on a track without a `sound` |
| `takes { … }` | Plays the chosen parts of [takes](lang-audio.md#takes), only on a track without a `sound` |
| `voicing: close(c4)` | Sets [how `chord` is laid out](lang-chords.md#voicing) |
| `$name` | Puts in a [fragment](lang-let.md) |

Bars and `loop` line up from the start of the section, in the order written. `bar`, `pickup`, `voice`, `free`, `audio` and `takes` work the same wherever they stand. Bars of notes and rows of drums cannot share one `{ }`.

## loop {#loop}

- It holds one bar or more.
- It stops at the end of the section, even in the middle.
- Bars can stand before a `loop`, but not after it.

## bar {#bar}

- Bars are counted from 1 at the start of the section. `3..4` means bars 3 and 4.
- It must hold as many bars as it replaces.
- It replaces the bars after `loop` and `%` have repeated them.
- In drums, it replaces only the rows that it has.
- It cannot begin with `~`. A note held from before ends where the replaced bar begins.
- A bar can be replaced only once.

## pickup {#pickup}

- Its end meets the start of the section. If it is shorter than a bar, write no `|`.
- The sounds of the section before go on under it. If a note of the same track is still sounding, there is a warning.
- At the start of the song, it makes the song begin before bar 1. Bar numbers stay the same.
- It uses the chords and key of the section that it leads to.
- A part or voice can have one. It must be shorter than the section before it.

## Hold a note past the section {#over}

`~:2` after the last `|` holds the last note for two steps into the next section. It does not work after a rest, or inside `loop`, `bar`, `pickup` or a fragment. If the next section has a note of the same pitch, the held one ends before it.

## voice {#voice}

- In a part with `voice`, all bars and `loop` go inside a `voice`.
- Each voice can have its own `@`, `!`, `loop`, `bar` and `pickup`.
- A name can be used once in a part. A `voice` cannot be inside another.

## free {#free}

```soraoto
free { 1.3+1/32 e5 1/8 !0.4  2.1 c5 1/4 !0.3 }
```

Each note has its place, pitch and length, in this order. A velocity and `{ }` can follow.

| Piece | How to write it |
|---|---|
| Place | `bar.beat`, both counted from 1. `2.10` is beat 10 of bar 2 |
| Shift | `+1/32` for later, `-1/64` for earlier. Optional |
| Pitch | A note with its octave, a stack, or the name of a drum |
| Length | `1/8`, `1/8t` and so on |

A beat is the note in the lower number of the time signature. A note must begin and end inside the section. It sounds together with the notes in the bars of the part.

## Related pages {#related}

- [Notes](lang-notes.md): what is in a bar
- [Sections](lang-section.md#copy): copy another part
- [Repeat and reuse](dsl-reuse.md): the same by purpose
