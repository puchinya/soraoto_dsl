# Flanger

An effect that adds a copy after a very short, moving delay. It sweeps through the sound like a jet.

![The card of the Flanger](../figures/en/device-flanger.webp)

## When to use it {#use}

- Motion on guitars and pads: start with the defaults and set the amount with `mix`.
- A drum fill that flies past: set `rate` to about 0.1 Hz and `feedback` to 0.75.
- A metallic ring: set `delay` to 1 ms or less and `feedback` to 0.85 or more.
- A hollow sound without weight: set `feedback` to -0.7.
- In time with the song: write the length of one movement as a note, such as `cycle: 1/1`.

```soraoto example=flanger
title: "Flanger example"
tempo: 96

track Guitar {
  sound: SoraotoSynth.clean_guitar
  effects { Flanger { rate: 0.25hz  depth: 0.8  feedback: 0.6 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | Fmaj7 | C | G | }
  Guitar = chords |> PianoVoicing(range: c3..c5)
}
```

With more `feedback` one pitch begins to ring. Lower it if it clashes with the song. The movement follows the position in the song, so it sounds the same wherever you start to play.

## Presets {#presets}

::presets Flanger *

## Controls {#controls}

::parameters Flanger *
