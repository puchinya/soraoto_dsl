# Fragments with `let`

Name what comes again and use it with `$`.

```soraoto
let riff = { @8 c4 e g e c e g e | }
let groove = drums { @16 Kick: x...x...x...x... |  Snare: ....X.......X... | }
let turn = chords { Am7 | F | C | G | }
let motif($root) = { @8 $root:2 e4 $root }
let warm = ChannelStrip { low_gain: 2db }

track Keys { sound: SoraotoSynth.ep_keys  effects { $warm } }
track Drums { sound: SoraotoDrums.pop }

section Verse 4 {
  chords { $turn }
  Keys { $riff*2 | $motif(g4) c4:2 | $riff | }
  Drums { loop { $groove } }
}
```

- Kinds: `{ }` notes, `drums { }`, `chords { }`, `curve { }`, `effects { }`, `lyrics { }`, a sound or effect with settings, or a value such as `-3db`.
- A fragment with `|` stands alone between two `|`. One without `|` is part of a bar and counts with its length.
- `@`, `!` and octave numbers do not pass between a fragment and the place that uses it.
- `loop`, `%` and `( )*N` may be inside. `voice`, `bar`, `pickup`, `voicing` and `free` may not.
