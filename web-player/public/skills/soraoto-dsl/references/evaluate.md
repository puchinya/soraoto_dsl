# Judge a song and mend it

1. Notes first, no render: `measure_song` with `harmony`, `structure`, `phrases`, `motifs`, `tension`, `arrangement`. They describe; a note outside a chord or a repeat may be meant. `read_notes` shows what sounds.
2. `render_song` once, whole: ask `get_render_status` until `done`. Then `about: ["loudness", "balance", "masking", "faults"]`. Alone, a topic gives more. `delta` is current minus `compare_to`.
3. If you can hear, `listen_to_song` where the numbers point.
4. Change one thing as a candidate, render those bars, `compare_renders`. Better? `restore_render`.
5. Taste? `ask_user` with both.
6. At the end render the whole song.

| Found | Try |
|---|---|
| no phrase or motif comes back | repeat one, change its end |
| chorus like the verse | more tracks, higher notes |
| two lines in one register | another octave, or rests |
| much `low_mid` | `hpf_freq` on pads and keys |
| bass and kick share a band | `duck` |
| dull before the effects | another sound |
| dull only after them | `each_effect`, then `effects` by `effect` |
| `may_vary` | `again: true` shows how much |

```soraoto
track Pad { sound: SoraotoSynth.warm_pad  effects { ChannelStrip { hpf_freq: 180hz } } }
track Bass { sound: SoraotoSynth.pluck_bass  duck { Drums.Kick: -5db } }
track Drums { sound: SoraotoDrums.pop }
section A 1 { Drums { Kick: x...x...x...x... | } }
```

Our samples: pop -12.7 LUFS, game -12.4, techno -13.6, jazz -14.4; crest 14 to 16 dB. Peaks below -1 dBTP.
