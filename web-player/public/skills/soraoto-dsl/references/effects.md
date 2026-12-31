# Choose and set effects

`wanted_and_effect` lists what each effect is for, its name and its presets. Go on with `from` to see all.

```soraoto
track Guitar {
  sound: SoraotoSynth.driven_guitar
  effects { NoiseGate.guitar_hum  Distortion.crunch { drive: 14db }  Chorus.subtle }
}
```

- Order: gate, distortion, EQ, compressor, chorus, echo, reverb.
- Start with a preset, then set one or two values. `list_sounds` tells what each does.
- Use few. Many sounds already have chorus or drive inside.
- Raise `drive`, lower `output`: louder is not better.
- Reverb: on a bus, `mix: 1.0`. Limiter: last on the master.
- `Sidechain`: write `duck` (topic `mix`).
