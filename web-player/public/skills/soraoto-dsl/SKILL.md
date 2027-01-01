---
name: soraoto-dsl
description: Write and edit songs in Soraoto DSL, the text language of Soraoto. Use to make, change, fix or read a .soraoto song.
---

# Soraoto DSL

A song is one text: settings, tracks, sections with notes, their order.

```soraoto
title: "Song"
tempo: 120
meter: 4/4
key: C.major

track Piano { sound: SoraotoSynth.concert_grand  gain: -6db }
track Drums { sound: SoraotoDrums.pop }

section Verse 2 {
  chords { C | Am7 | }
  Piano { @8 c4:2 e g c5:2 g4 e | a4:4 [c4 e]:4 | }
  Drums { @16 Kick: x...x...x...x... | % |  Hat: x.x.x.x.x.x.x.x. | % | }
}

arrangement { Verse*2 }
```

## How to work

1. Read the topics you need, `mistakes` before the first song, `compose` before a whole one.
2. Look up sounds and parameters. Unknown names are errors. Before you tune a sound: `read_plugin_guide`.
3. Write a short song, check it, then add. Edit with `revision`.

## Topics

- `compose`: a song, step by step
- Habits of a kind: `anime jpop rock edm jazz game`
- `notes`: pitch, length, strength, stacks
- `repeats`: `%`, `loop`, `bar`, `pickup`, `voice`
- `drums`: lanes and cells
- `chords`: progressions, notes that follow
- `structure`: sections, copies, tempo
- `fragments`: `let` for what recurs
- `macros`: arpeggios, voicings, swing
- `sounds`: choose and compare
- `mix`: tracks, sends, buses
- `effects`: choose and order
- `automation`: changing values
- `lyrics`: words, readings
- `singing`: mend a voice
- `evaluate`: judge sound and notes
- `mistakes`: errors
