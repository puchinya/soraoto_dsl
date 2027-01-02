# Sidechain

An effect that turns a sound down while another one plays. Use it to make room for the kick in a bass or a pad.

## When to use it {#use}

You normally do not add this effect yourself. Use **Ducking** under **Routing**, as in [Turn a sound down while another plays](sends.md#ducking). In the source, write `duck`.

```soraoto example=sidechain
title: "Ducking example"
tempo: 124

track Drums { sound: SoraotoDrums.edm }
track Pad {
  sound: SoraotoSynth.supersaw_lead
  gain: -14db
  duck { Drums.Kick: -12db { attack: 5ms  release: 200ms } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { Am | F | C | G | }
  Drums { @16 loop { Kick: x...x...x...x... | } }
  Pad = chords |> ChordVoicing(range: c4..c6)
}
```

```soraoto
duck { Drums.Kick: -12db { attack: 5ms  release: 200ms } }
```

`Drums.Kick` means that only the kick of the track Drums triggers it. With `Drums`, all of the drums do.

## Controls {#controls}

The value of `duck` becomes `amount`, and `attack` and `release` become the controls with those names.

::parameters Sidechain *
