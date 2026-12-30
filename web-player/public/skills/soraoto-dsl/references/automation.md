# Values that change

In a section, `Name.what` sets a value for that section. After it, the value of the track comes back.

```soraoto section
section Chorus 4 {
  Lead { @1 c5 | d5 | e5 | f5 | }
  Keys { @2 c4 e | %*3 | }
  Lead.gain: -2db
  Lead.sound.filter_cutoff { 1.2khz -> 4.5khz ease_in | ~ | 2khz -> 6khz | ~ | }
  Lead.dynamics { mf | % | mf -> f | f | }
  Keys.sustain { @8 1:7 0:1 | %*3 | }
}
```

- Targets: `gain mute pan balance width`, `send.Bus`, `sound.parameter`, `effects.Effect.parameter`, `dynamics`, and the pedals `sustain sostenuto una_corda half_pedal`.
- `Name` is a track, group, bus or instrument. `dynamics` needs a track.
- `a -> b` moves; add `ease_in`, `ease_out` or `ease_in_out`. `~` holds.
- With `|`, values follow the bars. Without any `|`, they share the whole section: `Lead.gain { -12db -> 0db }`.
- A pedal is down at 1 and up at 0. Lift it when the chord changes.
- On a track, `modulate { sound.filter_cutoff: 800hz { lfo: sine  rate: 1/4 } }` moves a parameter in cycles, and `modulate { sound.filter_cutoff: 2khz { envelope { attack: 5ms  decay: 200ms  sustain: 0.3  release: 200ms } } }` with every note. An envelope needs all four, and a track or shared instrument that plays notes. Add `trigger: single` to start it only on a note that begins while no other sounds: a melody without gaps then starts it once.
- `Lead.dynamics` sets how hard notes are played, `Lead.gain` how loud the track is.
