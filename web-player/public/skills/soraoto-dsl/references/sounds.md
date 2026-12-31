# Choose a sound

1. `list_sounds` with `traits`, not many words. Ask for two or three things:
   - rock rhythm guitar: `{ family: "guitar", role: "rhythm", genre: "rock" }`
   - low bass: `{ role: "bass", notes: "c1-c2" }`
   - bright lead: `{ role: "lead", tone: "bright" }`
2. `list_sounds` with a preset as `name` tells more. `suggested` is advice of its author, `facts` hold always, `unknown` is what nobody says. Do not fill that in.
3. Compare 2 to 4 with `audition_sound`: `track` and bars of the open song, or a `phrase`. `get_render_status` until done. Look at `lufs`, `attack_ms`, `rings_ms`, bands.
4. Put the best in with `edit_song`, render those bars, `compare_renders`.
5. To tune one: `read_plugin_guide` tells which parameter does what.

```soraoto
track Rhythm { sound: SoraotoSynth.driven_guitar  gain: -9db }
track Bass { sound: SoraotoSynth.picked_bass  gain: -6db }
section A 1 {
  Rhythm { @8 [e2 b e3]:2 [e2 b e3] [e2 b e3] [g2 d3 g]:2 [a2 e3 a]:2 | }
  Bass { @8 e1 e e e g g a a | }
}
```

- Outside its range a sound mostly plays, but less like the instrument.
- `plays: "lines"` is one note at a time. With one voice a chord loses notes.

## Singing voices

- The range is often `unknown`. Render a line, then `measure_song` with `about: "vocal"`. Unsteady or far off: the pitch does not suit the voice.
- VOICEVOX: `style` is who sings, `teacher` is how. `key_range` fits the teacher to the line and leaves the pitch: lower for low notes (-12), higher for high ones.
