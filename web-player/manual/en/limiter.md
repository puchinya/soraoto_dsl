# Limiter

An effect that holds back only the highest peaks, so that the sound never passes a level you set. It usually comes last on the master.

![The card of the Limiter](../figures/en/device-limiter.webp)

## When to use it {#use}

- To avoid clipping, keep a Limiter with a `ceiling` of -1 dB on the master of each new song.
- To make a song louder, raise `input_gain` little by little. Beyond 3 dB, check by ear that the sound is not squashed.

```soraoto example=limiter
title: "Limiter example"
tempo: 120

track Drums { sound: SoraotoDrums.edm }
master { effects { Limiter { ceiling: -1db  input_gain: 2db } } }

section A 2 { Drums { @16 loop { Kick: x...x...x...x... |  Clap: ....x.......x... |  Hat: ..x...x...x...x. | } } }
```

For levels to aim for, see [Set the loudness of the song](loudness.md).

## Controls {#controls}

::parameters Limiter *
