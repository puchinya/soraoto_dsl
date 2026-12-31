# EQ

An effect that sets the volume of each range of pitch. It has eight bands, and each can do something different.

![The card of the EQ](../figures/en/device-eq.webp)

## When to use it {#use}

- To clear up a muddy sound, lower 200 to 400 Hz by 2 to 4 dB.
- To bring a voice or lead forward, raise 2000 to 4000 Hz a little.
- To remove lows that you do not need, use a `high_pass` at 80 to 120 Hz on everything but the bass and the kick.

```soraoto example=eq
title: "EQ example"
tempo: 96

track Keys {
  sound: SoraotoSynth.ep_keys
  effects {
    EQ {
      band1_enabled: true  band1_type: high_pass  band1_frequency: 100hz
      band2_enabled: true  band2_type: peak  band2_frequency: 300hz  band2_gain: -3db  band2_q: 1.2
      band3_enabled: true  band3_type: high_shelf  band3_frequency: 6khz  band3_gain: 2db
    }
  }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Cmaj7 | Am7 | Dm7 | G7 | }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

> [!TIP]
> When something is missing, first lower the band that is in the way. The volume does not rise, so it is easier to hear whether it got better.

While the song plays, the [frequencies](loudness.md#analyzer) of this track are behind the line of the bands, so you can see where to put a band. It is the sound after all effects and the volume.

## Controls {#controls}

The eight bands, from `band1_` to `band8_`, all have the same controls. In the source, a band also needs `band1_enabled: true`.

::parameters EQ band1_*

For a low cut, three bands and compression in one effect, [ChannelStrip](channel-strip.md) is quicker.
