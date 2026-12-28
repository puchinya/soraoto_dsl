# Sends and ducking

`send` passes sound to a bus. `duck` lowers the volume while another sound plays.

```syntax
send { BusName: amount  BusName: amount pre }
duck { Source: amount { attack: time  release: time } }
```

## Example {#example}

```soraoto example=lang-routing
title: "Sends and ducking"
tempo: 124
key: A.minor

track Drums { sound: DrumMachine.edm  gain: -4db }
track Pad {
  sound: SuperSynth.warm_pad
  gain: -6db
  duck { Drums.Kick: -10db { attack: 4ms  release: 180ms } }
}
track Pluck {
  sound: SuperSynth.bright_pluck
  gain: -10db
  send { Room: -12db  Echo: -16db pre }
}
bus Room { effects { Reverb.room { mix: 1.0 } } }
bus Echo { effects { StereoDelay { mix: 1.0 } }  send { Room: -18db } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am | F | C | G | }
  Drums { loop { Kick: x...x...x...x... |  Hat: ..x...x...x...x. | } }
  Pad = chords |> PadVoicing(range: c4..c6)
  Pluck { @8 loop { a4 _ e5 _ c5 _ e5 _ | } }
}
```

What you hear: the pad gets softer with each kick. The short notes have the sound of a room, and echoes on the left and right.

## The way of the sound {#order}

1. The instrument
2. `effects`
3. `duck`
4. A `send` with `pre` takes the sound here
5. `gain`, `mute`
6. `pan`, `balance`, `width`
7. A `send` takes the sound here
8. On to the `group` or `master`

## send {#send}

- The amount is a volume such as `-12db`. `0db` sends the sound as loud as it is.
- Only a `bus` can take it. A channel can send to the same bus once.
- The sound itself still goes on its way. This is why effects on such a bus use `mix: 1.0`.
- With `pre`, the sound is taken before `gain` and `pan`. Lowering `gain` does not change what is sent. `mute` stops it, too.
- A bus can send to another bus. Sound that comes back to where it was is an error.

## duck {#duck}

| Piece | What you can write |
|---|---|
| Source | A track such as `Drums`, an `instrument`, or a lane such as `Drums.Kick` |
| Amount | How far to lower it at most, `-24db` to `0db` |
| `attack` | The time to go down. Optional |
| `release` | The time to come back. Optional |

- Each line adds one [Sidechain](sidechain.md) after the `effects`. What you leave out has the first value of that effect.
- With a lane, only that drum lowers the sound. The track must have that lane in its performance.
- A channel cannot be its own source. For tracks that share an instrument, write the name of the `instrument`.

## Related pages {#related}

- [Share reverb and echo with a bus](sends.md): how to do it on the screen
- [Automation](lang-automation.md#targets): change the amount of a send along the way
