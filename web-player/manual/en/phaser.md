# Phaser

An effect that lets soft notches wander through the sound. It is rounder than a flanger.

![The card of the Phaser](../figures/en/device-phaser.webp)

## When to use it {#use}

- A seventies electric piano: start with the defaults.
- A pad that moves slowly and deeply: set `rate` to 0.15 Hz, `stages` to 8 and `feedback` to 0.6.
- A wide sound: set `spread` to 1.
- In time with the song: write the length of one movement as a note, such as `cycle: 1/1`.

```soraoto example=phaser
title: "Phaser example"
tempo: 84

track Keys {
  sound: SoraotoSynth.ep_keys
  effects { Phaser { rate: 0.5hz  depth: 0.6  stages: 4 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

Every two `stages` add one notch. A `mix` of 0.5 has the deepest notches, and at 1 there are none.

## Presets {#presets}

::presets Phaser *

## Controls {#controls}

::parameters Phaser *
