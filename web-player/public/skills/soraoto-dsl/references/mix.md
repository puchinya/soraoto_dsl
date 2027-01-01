# Tracks and mix

```soraoto
track Lead {
  sound: SoraotoSynth.mono_lead { portamento: 25ms }
  gain: 2db  pan: -0.1
  effects { ChannelStrip { hpf_freq: 110hz  comp_ratio: 3 } }
  send { Room: -13db }
}
track LeadDouble = Lead { pan: 0.3 }
track Drums { sound: SoraotoDrums.pop }
track Bass {
  sound: SoraotoSynth.picked_bass
  duck { Drums.Kick: -6db { attack: 3ms  release: 190ms } }
}
bus Room { effects { Reverb.room { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db  input_gain: 3db } } }

section A 1 { Lead { @1 c4 | }  LeadDouble = Lead  Bass { @1 c2 | }  Drums { Kick: x...x...x...x... | } }
```

- A sound or effect is `Name`, `Name.preset`, or either with `{ parameter: value }`. Look the names up. A plugin needs its line at the top: `import plugin Name from plugin.id`, or a place in quotes, as the search gives it.
- Units: `-6db 2khz 25ms 0.4s 12st`. `pan` is -1 to 1.
- Effects run in the order written; the topic `effects` helps to choose. On a bus for sends, set `mix: 1.0`.
- `outputs { kick: KickBus }` in a track plays that part of `SoraotoDrums` (`kick snare hat tom cymbal perc`) in a bus instead, for effects of its own.
- `group Band { track A { ... } track B { ... }  gain: -2db }` mixes tracks together.
- `instrument Grand { sound: ... }` with `sound: Grand` in two tracks shares one sound, as for two hands.
- Level: tracks at about -6 to +5 db, and a `Limiter { input_gain: 3db }` last on the master. `render_song` gives the loudness.
