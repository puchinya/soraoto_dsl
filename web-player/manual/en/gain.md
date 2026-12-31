# Gain

An effect that changes only the volume. The tone stays the same.

![The card of Gain](../figures/en/device-gain.webp)

## When to use it {#use}

- To set the level between effects, such as how hard a sound goes into a distortion or a compressor.
- To move the volume and leave the fader alone, write a fade as automation.

```soraoto example=gain
title: "Gain example"
tempo: 90

track Pad { sound: SoraotoSynth.warm_pad  effects { Gain { gain: -6db } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Pad { @1 [c4 e g] | [a3 c4 e] | [f3 a c4] | [g3 b d4] | }
  Pad.effects.Gain.gain { -30db -> 0db ease_out }
}
```

Set the volume of a whole track with its fader in the [mixer](mix.md).

## Controls {#controls}

::parameters Gain *
