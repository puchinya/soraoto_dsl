# Common mistakes

| Wrong | Right |
|---|---|
| `{ c4 e g c }` in 4/4 without `\|` | `{ c4 e g c5 \| }` |
| `\| e g c4 \|` | `\| e4 g c \|`: each bar begins with an octave number |
| `c4 :2`, `c4: 2` | `c4:2` |
| `c4>:2` | `c4:2>`: length, mark, strength, attributes |
| `C4` as a note | `c4`; a capital letter is a chord |
| a name without `$` for a `let` | `$riff` |
| `gain: $base + 2db` | `gain: ($base + 2db)` |
| `track e4 { }` | another name: note names and words such as `bar`, `voice`, `free` are taken |
| kanji without a reading: `"今日は"` | `"今日{きょ}{う}は{わ}"`: shown as written, sung as read |
| `root2` where no chord is | write `chords` for all bars |

When a bar is too long, add up the lengths: at `@8` in 4/4 they make 8, at `@16` they make 16. A drum bar has 16 cells. A bar that is too short is only a warning, but the rest is silent.

Not in this player: `component`, `tab`, `strum`, and `modulate` for `gain` or `pan`. Audio files work: see `structure`.

When an edit is refused, read the line and column of the error, fix that place, and try again. Fix the first error first: later ones often come from it.
