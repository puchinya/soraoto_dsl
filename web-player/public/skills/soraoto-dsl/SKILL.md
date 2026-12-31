---
name: soraoto-dsl
description: Write and edit songs in soraotoDSL, the text language of soraoto. Use when you make, change or fix a .soraoto song, or read one.
---

# soraotoDSL

A song is one text: settings, tracks, sections with notes, and their order.

```soraoto
title: "Small Song"
tempo: 120
meter: 4/4
key: C.major

track Piano { sound: SoraotoSynth.concert_grand  gain: -6db }
track Drums { sound: DrumMachine.pop }

section Verse 2 {
  chords { C | Am7 | }
  Piano { @8 c4:2 e g c5:2 g4 e | a4:4 [c4 e]:4 | }
  Drums { @16 Kick: x...x...x...x... | % |  Hat: x.x.x.x.x.x.x.x. | % | }
}

arrangement { Verse*2 }
```

## How to work

1. Read the topics that you need, `mistakes` before the first song, `compose` before a whole one.
2. Look up sounds and parameters. An unknown name is an error.
3. Write a short song, check it, then add to it. Edit with `revision`.

## Topics

- `compose`: a whole song, step by step
- Habits of a kind: `anime jpop rock edm jazz game`
- `notes`: pitch, length, strength, stacks
- `repeats`: `%`, `loop`, `bar`, `pickup`, `voice`
- `drums`: lanes and cells
- `chords`: progressions, notes that follow
- `structure`: sections, copies, tempo
- `fragments`: `let` for what comes again
- `macros`: arpeggios, voicings, swing
- `sounds`: choose and compare
- `mix`: tracks, sends, buses
- `effects`: choose and order
- `automation`: values that change
- `lyrics`: words to sing
- `singing`: mend a voice
- `evaluate`: judge sound and notes
- `mistakes`: errors
