# Drums

A drum part has lanes. One character is one cell, `@16` by default, so a 4/4 bar has 16 cells.

```soraoto drums
{
  @16
  Kick:  x...x...x...x... | %*3 |
  Snare: ....X.......X... | %*2 | ....X..g.r.xXXXX |
  Hat:   x.x.x.x.x.x.x.o. | %*3 |
  Crash: x............... | _ | _ | _ |
}
```

- Cells: `.` rest, `x` hit, `X` accent, `g` ghost, `o` open, `c` closed, `r` two quick hits, `f` flam.
- Lanes of SoraotoDrums: Kick Snare Hat OpenHat PedalHat Crash Ride LowTom MidTom HighTom FloorTom Rim Clap Cowbell Tambourine Shaker Splash China RideBell HighBongo LowBongo MuteConga HighConga LowConga HighTimbale LowTimbale HighAgogo LowAgogo Cabasa Maracas Guiro Claves HighBlock LowBlock MuteTriangle Triangle.
- Spaces inside a bar do not count. `_ |` rests for a bar.
- Write each lane once in a part. Notes and lanes do not mix in one part.
- `loop`, `bar`, `( ... | )*N` work as in notes. `bar 4 { Snare: ... | }` changes only that lane.
- A fragment before the lanes gives a base; a lane that you write replaces the one with its name: `Drums { $groove Snare: ....X.......X... | }`.
- For a lighter or stronger part, write `!0.5` or `!f` before the lanes.
