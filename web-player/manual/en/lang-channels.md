# Tracks and channels

Sound can pass through five kinds of channels. Each stands outside everything else in the song, with its settings in `{ }`. A `group` can also contain `track` and `group`.

```syntax
track Name { … }
track Name = OtherTrack { … }
group Name { … }
bus Name { … }
instrument Name { … }
master { … }
```

## Example {#example}

```soraoto example=lang-channels
title: "Tracks and channels"
tempo: 112
key: F.major

instrument Grand { sound: SoraotoSynth.concert_grand  gain: -4db  send { Hall: -14db } }
track Right { sound: Grand }
track Left { sound: Grand }

group Strings {
  gain: -6db
  apply: Humanize(timing: 8ms, velocity: 0.04, seed: 2)
  track High { sound: SoraotoSynth.violin  pan: -0.3 }
  track Low = High { sound: SoraotoSynth.cello  pan: 0.3 }
}
bus Hall { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Right { @8 loop { a4 c5 f5 c5 g4 c5 e5 c5 | } }
  Left { @1 f2 | c3 | d3 | c3 | }
  Right.sustain { @8 1:7 0 | %*3 | }
  High { @1 c5 | e5 | f5 | e5 | }
  Low { @1 a2 | c3 | a2 | g2 | }
}
```

What you hear: the right and left hand play one piano. The violin is on the left, the cello on the right.

## Kinds {#kinds}

| Kind | Role | Where its sound goes |
|---|---|---|
| `track` | Has one performance and one instrument | The `group` it is in, or `master` |
| `group` | Brings the tracks inside together | The `group` around it, or `master` |
| `bus` | Takes sound from a [send](lang-routing.md#send) | `master` |
| `instrument` | An instrument that [several tracks use](lang-channels.md#shared) | `master` |
| `master` | The whole song. Only one | The output |

## Items {#items}

| Item | Contents | Where |
|---|---|---|
| `sound` | [The instrument](lang-devices.md). A track without one plays only [audio](lang-audio.md) | `track`, `instrument` |
| `gain` | Volume. `0db` if not written | All |
| `mute` | `true` makes it silent | All |
| `pan` | Position between left and right, −1 to 1 | All |
| `balance` | Volume of left against right, −1 to 1 | All |
| `width` | Stereo width, 0 to 2. 0 is the center, 1 leaves it as it is | All |
| `effects { }` | [Effects](lang-devices.md#effects) | All |
| `duck { }` | [Lowers it with another sound](lang-routing.md#duck) | All |
| `modulate { }` | [Moves it with an LFO or an envelope](lang-modulation.md) | All |
| `send { }` | [Sends to a bus](lang-routing.md#send) | All but `master` |
| `outputs { }` | [Where outputs of the instrument go](lang-routing.md#outputs) | `track`, `instrument` |
| `audio { }`, `takes { }` | [Audio](lang-audio.md#linear) at places counted from the start of the song. Not together with `sound` | `track` |
| `apply` | [Macros](lang-macro.md#places) for all its performances | `track`, `group` |
| `performance` | [The kind of instrument](lang-performance.md) | `track` |
| `humanize { }` | [Small deviations](lang-channels.md#humanize) | `track` |
| `same_key` | [Equal keys](lang-channels.md#shared) that overlap | `instrument` |

A channel can have each item once. Items with a `{ }` take no `:`.

## Copy another track {#copy}

`track Low = High { … }` copies the settings of High and replaces only what you write. An item with `{ }`, such as `effects { }`, is replaced as a whole. The performance and automation are not copied. Only a `track` can do this.

## Share an instrument {#shared}

Make it with `instrument`, and write its name in the `sound:` of each `track`. The tracks then play one instrument, for example the right and left hand of a piano.

- Volume, position, effects and sends go into `instrument`. In the tracks, they are an error.
- The tracks can have `performance`, `apply` and `humanize`.
- A pedal in any one of the tracks works for the whole instrument.

| `same_key` | When notes of the same pitch overlap |
|---|---|
| `merge` | They sound as one key. This is used if nothing is written |
| `independent` | Each sounds as a note of its own |

## humanize {#humanize}

```syntax
humanize { timing: 5ms  velocity: 0.05  seed: 7 }
```

Gives all notes of the track small deviations. It works last, after all macros.

| Item | Value | Without it |
|---|---|---|
| `timing` | How far notes may move, such as `5ms` or `1/64` | `0` |
| `velocity` | How much the velocity may change, 0 to 1 | `0` |
| `seed` | A number that chooses the deviations. A whole number from 0 | `0` |

## Related pages {#related}

- [Instruments and effects](lang-devices.md)
- [Sends and ducking](lang-routing.md)
- [Automation](lang-automation.md): change values along the way
