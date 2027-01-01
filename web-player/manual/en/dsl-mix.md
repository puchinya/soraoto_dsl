# How to write tracks, the mix and automation

Instruments, effects, volumes, and values that move.

## Example {#example}

```soraoto example=dsl-mix
title: "How to write a mix"
tempo: 122

track Drums { sound: SoraotoDrums.edm  gain: -4db }
group Synths {
  gain: -2db
  track Bass {
    sound: SoraotoSynth.synth_bass
    gain: -8db
    duck { Drums.Kick: -6db { attack: 3ms  release: 190ms } }
  }
  track Lead {
    sound: SoraotoSynth.mono_lead { portamento: 25ms }
    gain: -10db  pan: -0.1
    effects { ChannelStrip.lead  Delay { time: 1/8d  mix: 0.2 } }
    send { Room: -13db }
    modulate { sound.filter_cutoff: 400hz { lfo: sine  rate: 1/2 } }
  }
}
bus Room { effects { Reverb.room { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am | F | C | G | }
  Drums { loop { Kick: x...x...x...x... |  Hat: ..x...x...x...x. | } }
  Bass { loop { @8 root2 root root root root root root root | } }
  Lead { @4 e5 c5 a4:2 | f4 a4 c5:2 | g4 c5 e5:2 | d5:4 | }
  Lead.sound.filter_cutoff { 900hz -> 5khz ease_in | ~ | 5khz -> 1.5khz | ~ | }
  Lead.send.Room: -8db
}
```

What you hear: the bass goes down with each kick. The lead slowly gets brighter, then a little darker.

## What a track has {#track}

| How to write it | Meaning |
|---|---|
| `sound: SoraotoSynth.ep_keys` | Instrument and preset |
| `gain: -8db` | Volume |
| `pan: -0.1` | Left and right. -1 is left, 1 is right |
| `width: 1.2` | Stereo width |
| `mute: true` | Silent |
| `effects { … }` | Effects, in the order you write them |
| `send { Room: -13db }` | How much goes to a bus. With `pre` after it, the sound before the volume |
| `duck { … }` | Goes down while another sound plays |
| `modulate { … }` | Moves a value in cycles or with the notes |
| `apply: Swing(amount: 0.5)` | A macro for all parts |
| `humanize { timing: 5ms  velocity: 0.05  seed: 7 }` | Varies all parts a little |
| `performance: guitar` | The kind of instrument |

`track Double = Lead { pan: 0.3 }` copies the settings of Lead and changes only what you write.

## Buses, groups and the master {#channels}

- `bus` takes the sound that several tracks send. Set effects such as reverb there to `mix: 1.0`.
- `group` holds tracks, for one volume and one chain of effects.
- `master` is the whole song. Put a `Limiter` last.
- `instrument` is one instrument for several tracks, such as the right and left hands of a piano.

## Units {#units}

| How to write it | Meaning |
|---|---|
| `-6db` | Volume |
| `800hz`, `2khz` | Frequency |
| `25ms`, `0.4s` | Time |
| `1/8`, `1/8d`, `1/8t` | Note length, dotted, triplet |
| `12st`, `7cent` | Semitones, hundredths of a semitone |

## Automation {#automation}

In a section, write `Track.control` and how its value moves.

```soraoto
Lead.sound.filter_cutoff { 900hz -> 5khz ease_in | ~ | 5khz -> 1.5khz | ~ | }
```

| How to write it | Meaning |
|---|---|
| `Lead.gain: -2db` | One value for the whole section |
| `-12db -> -6db` | Changes in a straight line |
| `-12db -> -6db ease_in` | The shape of the change. Also `ease_out`, `ease_in_out` and `step` |
| `~` | Stays at the value before |
| `Lead.effects.Delay.mix` | A control of an effect |
| `Lead.send.Room` | How much is sent |
| `Lead.dynamics { p -> f }` | The velocity of the notes |
| `Piano.sustain { 1 }` | The pedal |

After the section, the value of the track is back. Without any bar line, the movement takes the whole section.

## All the rules {#reference}

- [Tracks and channels](lang-channels.md)
- [Instruments and effects](lang-devices.md)
- [Sends and ducking](lang-routing.md)
- [Automation](lang-automation.md)
- [Modulation](lang-modulation.md)
