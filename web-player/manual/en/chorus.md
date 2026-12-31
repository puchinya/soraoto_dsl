# Chorus

An effect that adds copies which drift a little, so that one sound becomes thick and wide.

![The card of the Chorus](../figures/en/device-chorus.webp)

## When to use it {#use}

- A wider electric piano or clean guitar: start with the defaults and set the amount with `mix`.
- Many players from one string or pad sound: set `voices` to 4 and `depth` to 0.3.
- On a bass: set `low_cut` to 250 Hz, and the low end stays steady.
- A wavering pitch: set `voices` to 1, `mix` to 1, `width` to 0, and `rate` to about 5 Hz.

```soraoto example=chorus
title: "Chorus example"
tempo: 84

track Keys {
  sound: SoraotoSynth.ep_keys
  effects { Chorus { rate: 0.7hz  depth: 0.25  delay: 10ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Fmaj7 | Em7 | Dm7 | Cmaj7 | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

If the pitch sounds sour, lower `depth` or `rate`. The movement follows the position in the song, so it sounds the same wherever you start to play.

## Presets {#presets}

::presets Chorus *

## Controls {#controls}

::parameters Chorus *
