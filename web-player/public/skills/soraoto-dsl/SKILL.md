---
name: soraoto-dsl
description: Write and edit songs in soraotoDSL, the text language of soraoto. Use when you make, change or fix a .soraoto song, or read one.
---

# soraotoDSL

A song is one text: settings, tracks with sounds, sections with notes, and the order of the sections.

```soraoto
title: "Small Song"
tempo: 120
meter: 4/4
key: C.major

track Piano { sound: SuperSynth.concert_grand  gain: -6db }
track Drums { sound: DrumMachine.pop }

section Verse 2 {
  chords { C | Am7 | }
  Piano { @8 c4:2 e g c5:2 g4 e | a4:4 [c4 e]:4 | }
  Drums { @16 Kick: x...x...x...x... | % |  Hat: x.x.x.x.x.x.x.x. | % | }
}

arrangement { Verse*2 }
```

## How to work

1. Read the topics below that you need. Read `mistakes` before the first song.
2. Look up sounds, effects and parameters. Do not guess: an unknown name is an error.
3. Write a short song, check it, then add to it. Read a part by `section` or `track`; edit with `revision`.

## Topics

- `notes`: pitch, length, bars, strength, stacks
- `repeats`: `%`, `loop`, `bar`, `pickup`, `voice`
- `drums`: lanes and cells
- `chords`: progressions, and notes that follow them
- `structure`: sections, arrangement, copies, tempo
- `fragments`: `let` for what comes again
- `macros`: arpeggios, voicings, swing
- `mix`: tracks, sends, buses
- `effects`: choose and order them
- `automation`: values that change, pedals
- `lyrics`: words for a vocal track
- `singing`: mend a voice
- `evaluate`: judge sound and notes
- `mistakes`: common errors
