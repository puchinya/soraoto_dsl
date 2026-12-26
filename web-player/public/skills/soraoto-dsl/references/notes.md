# Notes

A part is `Track { ... }` in a section. `|` ends each bar, also the last one.

```soraoto pattern
{ @8 !mf a4:2 b c#5 d:2 _ e | [c4 e g]:4 ~:2 _:2 | }
```

- Pitch: `c4` `f#4` `bb3`, lower case. Middle C is `c4`.
- The first note of every bar needs an octave number. Later notes take the number written before them, not the nearest octave: in `b4 c5`, the `5` is needed.
- `@8` sets the unit: eighth notes. `@4` is the default, `@16` sixteenths, `@8t` triplets, `@8d` dotted.
- `:N` multiplies the unit: at `@8`, `c4:2` is a quarter and `:1.5` a dotted eighth. No space before `:`.
- Every bar must add up. At `@8` in 4/4 the sum is 8.
- `_` rests, `~` holds the note before. `_ |` or `~ |` alone fills a bar.
- `[c4 e g]` sounds together. `c4*4` plays four times.
- Strength: `!0.8` or `!pp` to `!ff` after one note, or before the first bar for all. Default `mf`.
- `>` accents, `'` is staccato.
- Attributes come last: `c4:2>!0.9{ gate: 0.8 }`. `gate` scales how long it sounds, `grace: e5` adds a grace note.

`free` places notes off the grid, as `bar.beat+offset pitch length`:

```soraoto pattern
{ free { 1.1 c4 1/4  2.3+1/32 [e4 g4] 1/8 !0.8 } }
```
