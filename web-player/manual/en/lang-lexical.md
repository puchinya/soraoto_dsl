# Signs, blanks and names

How the characters of a song are divided, and what each piece is read as.

## Blanks and line breaks {#blanks}

Blanks and line breaks only separate words. Their number and place are free, and a line break means nothing. Bars end with `|`, not with the line.

A blank cannot stand in these places.

| Place | Right | Wrong |
|---|---|---|
| A note and its length | `c4:2` | `c4 :2`, `c4: 2` |
| A note and its `{ }` | `c4{ gate: 0.8 }` | `c4 { gate: 0.8 }` |
| Before a number of times | `c4*4`, `Chorus*2` | `c4 *4` |
| A name and its `(` | `$riff(e3)` | `$riff (e3)` |
| A note length | `1/8` | `1 / 8`, which is a division |

Around the `:` of a setting such as `gain: -6db`, or of a drum line such as `Kick: x...`, blanks are free.

## Comments {#comments}

```syntax
// To the end of the line
/* From here
   to here */
```

A comment makes no sound. A `/* */` can contain another one.

## Names {#names}

These rules hold for tracks, sections, `let`, `macro`, arguments and so on.

- A name has letters, digits and `_`. Letters of any language are fine. It cannot begin with a digit.
- Upper and lower case differ: `Lead` and `lead` are two names.
- Blanks and `-` cannot be in a name.
- A [reserved word](lang-lexical.md#reserved), or a note with its number such as `c4`, cannot be a name. An argument, which always has its `$` as in `$bar`, can.
- A drum line cannot have the name of a note such as `c` or `bb` either.

## Reserved words {#reserved}

These words have a meaning of their own, so they cannot be names.

| Kind | Words |
|---|---|
| Settings of the song | `title` `artist` `composer` `genre` `copyright` `comment` `tempo` `meter` `key` `tuning` `sample_rate` `bit_depth` |
| Pieces of a song | `track` `group` `bus` `master` `instrument` `section` `arrangement` `macro` `let` `import` `plugin` `from` `render` `export` |
| Fragments | `notes` `drums` `chords` `lyrics` `curve` `effects` |
| Inside a part | `loop` `bar` `pickup` `voice` `voicing` `free` `audio` `chord` |
| Mixing | `send` `duck` `modulate` `apply` `humanize` |
| Expressions | `if` `else` `match` `with` `return` `_` |
| Not available yet | `tab` `strum` `component` |

`tab`, `strum`, `component`, and `audio`, which is for audio files, do not work in this version. Using one is an error.

## Numbers {#numbers}

| Form | Examples |
|---|---|
| Whole numbers | `12`, `48_000` |
| Decimals | `0.5`. It cannot be written `.5` |
| Percent | `50%`, the same as `0.5` |
| With a unit | `-6db`, `2.5khz`. No blank between the number and its unit |

## Texts {#strings}

A text stands between two `"` on one line. These characters are written with a `\`.

| Form | Character |
|---|---|
| `\"` | `"` |
| `\\` | `\` |
| `\n`, `\r`, `\t` | Line break, carriage return, tab |
| `\u{1F3B5}` | A character by its number, with 1 to 6 hexadecimal digits |

## Related pages {#related}

- [The grammar](lang-grammar.md): the exact form of everything
- [Index of words](lang-index.md): what each sign and word means
