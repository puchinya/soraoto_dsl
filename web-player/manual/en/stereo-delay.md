# StereoDelay

A wide echo that can jump between left and right. It can also take lows and highs away from the repeats.

![The card of the StereoDelay](../figures/en/device-stereo-delay.webp)

## When to use it {#use}

- To jump from side to side, turn on `ping_pong`.
- To keep the echo behind the sound, set `feedback_low_pass` to 3000 to 6000 Hz.
- To make a sound wider, leave `ping_pong` off and give `left` and `right` slightly different lengths.

```soraoto example=stereo-delay
title: "StereoDelay example"
tempo: 100

track Lead { sound: SoraotoSynth.soft_lead  gain: -8db  send { Echo: -12db } }
bus Echo { effects { StereoDelay { time: 1/8d  ping_pong: true  mix: 1.0  feedback_high_pass: 300hz  feedback_low_pass: 5khz } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 { Lead { @4 e5 g5 a5:2 | g5:3 _ | d5 e5 g5:2 | e5:3 _ | } }
```

## Controls {#controls}

::parameters StereoDelay *
