# Judge a song and mend it

1. Notes first, without a render: `measure_song` with `harmony`, `melody`, `rhythm`, `structure`. `read_notes` shows what sounds.
2. `render_song` once, whole. It gives a `job`: call `get_render_status` until its state is `done`. Then `about: ["loudness", "balance", "masking", "faults"]` in one call. Alone, a topic gives more.
3. If you can hear, `listen_to_song`: one bar first, then the places that the numbers name.
4. Change one thing. Render those bars, then `compare_renders`. Worse? `restore_render`.
5. A matter of taste? `ask_user` with both renders.
6. At the end render the whole song again.

| Found | Try |
|---|---|
| muddy, much `low_mid` | `hpf_freq` on pads and keys |
| bass and kick share a band | `duck`, or another octave |
| dull before the effects | another sound: `audition_sound` |
| dull only after them | the effect, not the sound |
| peak above -1 dBTP | lower gains, `Limiter` on the master |
| chorus no louder than the verse | more tracks, higher notes |

```soraoto
track Pad { sound: SuperSynth.warm_pad  effects { ChannelStrip { hpf_freq: 180hz } } }
track Bass { sound: SuperSynth.pluck_bass  duck { Drums.Kick: -5db } }
track Drums { sound: DrumMachine.pop }
master { effects { Limiter { ceiling: -1db } } }
section A 1 { Drums { Kick: x...x...x...x... | } }
```

Our samples: pop -12.7 LUFS, game -12.4, techno -13.6, jazz -14.4; crest 14 to 16 dB; bass and kick share 12 to 22 %. Broadcast: -23. Notes outside the key may be meant.
