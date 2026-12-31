# Compressor

An effect that holds back loud parts, so that the volume varies less. The sound becomes even and dense.

![The card of the Compressor](../figures/en/device-compressor.webp)

## When to use it {#use}

| What you want | Values to start with |
|---|---|
| An even voice or lead | `ratio: 3`, `attack: 10ms`, `release: 100ms` |
| A steady bass | `ratio: 4`, `attack: 20ms`, `release: 150ms` |
| Drums with punch | `ratio: 4`, `attack: 30ms`, `release: 80ms` |
| A whole song held together | `ratio: 2`, `attack: 30ms`, `release: 200ms` |

1. Start with these values, and lower `threshold` until only the loud parts go down by 3 to 6 dB.
2. Raise `makeup` by as much as the sound went down.
3. Compare it with the sound without the effect, at the same volume.

```soraoto example=compressor
title: "Compressor example"
tempo: 104

track Bass {
  sound: SoraotoSynth.finger_bass
  effects { Compressor { threshold: -20db  ratio: 4  attack: 20ms  release: 150ms  makeup: 4db } }
}
master { effects { Limiter { ceiling: -1db } } }

section A 2 { Bass { @8 e2!0.9 e2!0.4 g2!0.7 a2 _ a2!0.5 b2 d3 | e2:2!f _ e3!p d3 b2 a2 g2 | } }
```

## Controls {#controls}

::parameters Compressor *

To turn a sound down while another plays, use [ducking](sends.md#ducking).
