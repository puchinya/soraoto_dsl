# PitchShifter

An effect that changes the pitch of the sound without changing the tempo. Mixed with the original, it adds octaves and second voices.

![The card of the PitchShifter](../figures/en/device-pitch-shifter.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| An octave below a bass or guitar | `pitch: -12st`, `window: 80ms`, `mix: 0.45` |
| A second voice a fifth higher | `pitch: 7st`, `mix: 0.4` |
| A thicker, slightly detuned sound | `fine: 12cent`, `window: 40ms`, `mix: 0.5` |
| Lower and heavier drums | `pitch: -5st`, `window: 30ms` |

1. Set how many semitones it moves with `pitch`. 12 is an octave.
2. Set the share of the original with `mix`. At 1 you hear only the shifted sound.
3. If notes seem to start twice, make `window` shorter. If low notes sound rough, make it longer.

```soraoto example=pitch-shifter
title: "PitchShifter example"
tempo: 100

track Bass {
  sound: SoraotoSynth.finger_bass
  effects { PitchShifter { pitch: 12st  mix: 0.35 } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Bass { @8 a1 a1 c2 a1 e2 d2 c2 g1 | a1 a1 c2 a1 e2 g2 e2 d2 | } }
```

It always moves by the same distance, so a second voice may leave the key of the song. Write notes for a voice that stays in the key. To transpose a whole instrument, transposing its notes also sounds better.

## Presets {#presets}

::presets PitchShifter *

## Controls {#controls}

::parameters PitchShifter *
