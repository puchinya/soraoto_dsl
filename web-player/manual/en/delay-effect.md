# Delay

A simple echo that repeats the sound. Left and right each repeat in their own place.

![The card of the Delay](../figures/en/device-delay.webp)

## When to use it {#use}

With a note length for `time`, the echo fits the beat. A dotted eighth (`1/8d`) is a classic for leads and guitars.

```soraoto example=delay
title: "Delay example"
tempo: 110

track Pluck { sound: SoraotoSynth.bright_pluck  effects { Delay { time: 1/8d  feedback: 0.4  mix: 0.25 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Pluck { @8 a4:2 c5:2 e5:2 d5:2 | c5:4 _:4 | } }
```

For an echo that is wider, or that gets darker as it repeats, use [StereoDelay](stereo-delay.md).

## Controls {#controls}

::parameters Delay *
