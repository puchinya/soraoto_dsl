# Tremolo

An effect that moves the volume up and down. When left and right take turns, the sound moves from side to side as an auto pan.

![The card of the Tremolo](../figures/en/device-tremolo.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| The tremolo of a guitar amp | `rate: 5.5hz`, `depth: 0.5` |
| A sound that moves from side to side (auto pan) | `rate: 0.5hz`, `depth: 0.7`, `spread: 1` |
| Long chords cut into a rhythm | `shape: square`, `cycle: 1/8`, `depth: 1` |

```soraoto example=tremolo
title: "Tremolo example"
tempo: 84

track Keys {
  sound: SoraotoSynth.ep_keys
  effects { Tremolo { cycle: 1/4  depth: 0.6  spread: 1 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

With the length of a note as `cycle`, the movement keeps to the tempo of the song, and `rate` does not count. Set it back to 0 to use `rate`.

## Presets {#presets}

::presets Tremolo *

## Controls {#controls}

::parameters Tremolo *
