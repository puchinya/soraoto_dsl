# Instruments and effects

Instruments and effects are written the same way: the name, then the preset, then the controls.

```syntax
Name
Name.preset
Name { control: value … }
Name.preset { control: value … }
```

## Example {#example}

```soraoto example=lang-devices
title: "Instruments and effects"
tempo: 118
key: D.minor

let bright = SoraotoSynth.pulse_lead { filter_cutoff: 6khz }
let space = effects { Delay { time: 1/8d  mix: 0.2 }  Reverb.room { mix: 0.15 } }

track Lead {
  sound: $bright
  gain: -10db
  effects { EQ { band1_enabled: true  band1_frequency: 200hz  band1_gain: -4db }  $space }
}
track Bass { sound: SoraotoSynth.synth_bass }
master { effects { Limiter } }

section A 4 {
  Lead { @8 loop { d5 a4 f5 d5 a5 f5 d5 a4 | } }
  Bass { @4 loop { d2 d2 a2 c3 | } }
}
```

What you hear: a bright lead with echoes and the sound of a small room.

## Where values come from {#values}

1. The first values of the plugin
2. Those of the preset, if there is a `.preset`
3. Those in the `{ }`

Later ones replace earlier ones. A control that you do not write keeps its value.

## Instruments {#sound}

They go into `sound:`. The standard ones are [SoraotoSynth](soraotosynth.md) and [SoraotoDrums](soraotodrums.md). Notes in a track without a `sound` are an error.

## Effects {#effects}

They stand in `effects { }` with nothing between them. The sound passes through them in this order. An effect can be there twice, but then [automation](lang-automation.md#targets) cannot point to it.

The standard effects are those in [the chapter on effects](channel-strip.md).

## Controls and values {#parameters}

The names, ranges and choices are on the page of each [instrument](soraotosynth-controls.md) and [effect](eq.md).

| Kind of value | How to write it |
|---|---|
| Volume, frequency, time | `-4db`, `200hz`, `10ms` |
| Semitones, cents | `12st`, `7cent` |
| Numbers, shares | `0.2` |
| On and off | `true`, `false` |
| A choice | A name such as `sine`, without `"` |
| A calculated value | `($level + 2db)`, in `( )` |

`time` of `Delay`, and `time`, `left` and `right` of `StereoDelay`, can also be a note length such as `1/8d`. The tempo of the song turns it into a time.

A value outside the range, an unknown name or a wrong unit is an error.

## Name and reuse {#let}

| Form | Where to use it |
|---|---|
| `let bright = SoraotoSynth.… { … }` | `sound: $bright` |
| `let echo = Delay { … }` | `effects { $echo }` |
| `let space = effects { … }` | `effects { EQ  $space }` |

You cannot add values with a `{ }` after a name made by `let`.

## Other plugins {#plugins}

Plugins that you added, and instruments of the sound server, first get a name with [`import plugin`](lang-import.md#plugins). Then they are used in the same way.

## Related pages {#related}

- [Tracks and channels](lang-channels.md): where to write them
- [Choose an instrument and shape its sound](sounds.md): how to do it on the screen
