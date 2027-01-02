# Write a song as text

Every song in Soraoto is text in a language called Soraoto DSL. What you do on the screen changes that text, so you can edit whichever way you like.

## Open an example {#example}

![The source and the screen show the same song](../figures/en/source.webp)

Open this song of two bars. The song you have open stays as it is.

```soraoto example=first-beat
title: "First source"
tempo: 100
meter: 4/4
key: C.major

track Drums { sound: SoraotoDrums.pop }
track Lead { sound: SoraotoSynth.soft_lead }

section A 2 {
  Drums {
    @16
    Kick:  x.......x....... | x.......x.x..... |
    Snare: ....x.......x... | ....x.......x... |
  }
  Lead {
    @8 e4 g4 a4 g4 _ e4 d4 c4 | @4 d4 e4 c4:2 |
  }
}
```

The source is closed at first. To open it, click :icon-source: **Source** in the top bar.

## Tracks and sections {#blocks}

`track` makes an instrument, and `section` makes one part of the song. `section A 2` is a section named “A” with two bars.

```soraoto
track Lead { sound: SoraotoSynth.soft_lead }
```

The sound stands after `sound:`. Change it to `SoraotoSynth.ep_keys` for an electric piano.

## Notes {#notes}

```soraoto
@8 e4 g4 a4 g4 _ e4 d4 c4 | @4 d4 e4 c4:2 |
```

| Text | Meaning |
|---|---|
| `e4` | The note E in octave 4. `f#4` is a sharp, `eb4` a flat |
| `_` | A rest |
| `~` | Holds the note before |
| `@8` | From here on, each note is an eighth |
| `c4:2` | Twice as long |
| `[c4 e4 g4]` | Several notes at once |

A vertical line ends each bar.

## Drums {#drums}

```soraoto
Kick:  x.......x....... | x.......x.x..... |
```

Each letter is a sixteenth. `x` is a medium hit, `X` a loud one, `g` a soft one, and `.` a rest.

## When something is wrong {#mistakes}

A red line marks the place, and the bottom left of the screen counts the errors, such as **Errors: 1**. On a phone held upright, a banner at the top does so when you leave the source or press Play. Click it for a list, and click a line of the list to go there. Until you correct the error, you hear the last content without one.

> [!TIP]
> Work on the screen and watch which part of the source changes. It is the quickest way to learn how to write it.

To learn it step by step, start with [How to write the form of a song](dsl-song.md) in Soraoto DSL basics. For the exact rules, see the [Soraoto DSL reference](lang-types.md).
