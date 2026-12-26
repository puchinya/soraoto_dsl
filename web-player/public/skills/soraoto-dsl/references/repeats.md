# Repeats and the shape of a part

| Text | Meaning |
|---|---|
| `%`, `%*3` | the bar before, once or 3 times |
| `( a4:4 \| b4:4 \| )*2` | a group of bars, 2 times in all |
| `c4*4` | one note, 4 times |
| `loop { ... }` | to the end of the section |
| `bar 4 { ... }`, `bar 3..4 { ... }` | puts other bars in place of these |
| `pickup { ... }` | sounds right before the section |
| `voice low { ... }` | a line of its own, at the same time |

```soraoto pattern
{ loop { @8 c3 g c4 g3 c3 g c4 g3 | } bar 4 { @4 c3:4 | } pickup { @8 g3 b } }
```

```soraoto pattern
{ voice high { @4 e5 d c d | e5:4 | } voice low { @1 c4 | c4 | } }
```

- Nothing may follow `loop` but `bar`, `pickup` and the like. No bars.
- `bar` counts from 1 in the section and cannot start with `~`.
- With `voice`, all bars go inside the voices.
- To hold a note over the end of a section, write `~:N` after the last `|`.
