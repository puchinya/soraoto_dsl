# ChannelStrip

The usual processing of a track in one effect. The sound goes through a low cut, an EQ with three bands, a compressor, width and balance.

![The card of the ChannelStrip](../figures/en/device-channel-strip.webp)

## When to use it {#use}

If in doubt, add one to each track and start from the preset for its instrument.

::presets ChannelStrip *

```soraoto example=channel-strip
title: "ChannelStrip example"
tempo: 100

track Drums { sound: SoraotoDrums.pop  effects { ChannelStrip.drums } }
track Bass { sound: SoraotoSynth.finger_bass  effects { ChannelStrip.bass }  gain: -6db }
track Keys { sound: SoraotoSynth.ep_keys  effects { ChannelStrip.keys { hpf_freq: 150hz } }  gain: -10db }
master { effects { ChannelStrip.mix_bus  Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am7 | D7 | Gmaj7 | Cmaj7 | }
  Drums { @16 loop { Kick: x.....x.x....... |  Snare: ....X.......X... |  Hat: x.x.x.x.x.x.x.x. | } }
  Bass { loop { @8 root2:3 root fifth:2 root:2 | } }
  Keys = chords |> PianoVoicing(range: c3..c5)
}
```

## Filters and EQ {#eq}

::parameters ChannelStrip hpf_freq low_* mid_* high_* lpf_freq

## Compression {#compression}

::parameters ChannelStrip comp_* makeup_gain

## Width and balance {#stereo}

::parameters ChannelStrip width balance mix
