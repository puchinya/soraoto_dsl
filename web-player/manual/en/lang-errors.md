# List of errors

All kinds of errors and warnings. [Correct errors and warnings](mistakes.md) shows step by step how to fix the most common ones.

The "Code" is for other tools, so that they can tell errors apart. It comes after `SORAOTO-`. The screen shows the place and an explanation.

## Characters and forms {#syntax}

| Code | What happened | What to do |
|---|---|---|
| `LEX-0001` | A `/*` has no `*/` at its end | Add the `*/` |
| `LEX-0002` | A text has no closing `"`, or an unknown form with `\` | Close it with `"`. Use one of the [forms](lang-lexical.md#strings) |
| `PARSE-0001` | Something stands where it cannot | Write one of the things shown as expected. Check the blanks, and whether a name is a [reserved word](lang-lexical.md#reserved) |
| `PARSE-0002` | A `{`, `(`, `[` or bar is not closed | Add the `}`, `)`, `]` or `|` |
| `PARSE-0003` | `tab`, `strum` or `component` is used. They do not work yet | Write it another way |

## Names {#names}

| Code | What happened | What to do |
|---|---|---|
| `NAME-0001` | A name, item, preset or choice was not found | If a similar one is shown, use that. Check upper and lower case |
| `NAME-0002` | A name or item is there twice | Remove one, or rename it |
| `NAME-0003` | Something uses itself, perhaps by way of others | Cut the circle in one place |
| `NAME-0004` | It is not clear which one is meant: the same name in two modules, or two equal effects | Write a `let` with that name in the song, or remove one |
| `NAME-0005` | A `let` or section is not used, or an `@` or `!` has no effect (warning) | Delete it if you do not need it |

## Values and types {#types}

| Code | What happened | What to do |
|---|---|---|
| `TYPE-0001` | The value is of another kind | Add a unit. See [Types and units](lang-types.md) |
| `TYPE-0002` | The value is outside its range | Keep to the range shown |
| `TYPE-0003` | Arguments or needed items are missing, too many, or have a wrong name | Correct what is in the `( )` or `{ }` |
| `TYPE-0004` | It cannot be used here | Move it to a place where it can |
| `TYPE-0005` | The first note of a bar has no octave | Add a number, as in `c4` |
| `TYPE-0006` | `root` or the like is used where there is no chord, or the chord does not have that note | Write `chords`, or use another note |
| `TYPE-0007` | The words and notes differ in number, or a sign in the lyrics is used wrongly | See [How words are divided](lang-lyrics.md#units) |

## Lengths {#time}

| Code | What happened | What to do |
|---|---|---|
| `TIME-0001` | It is longer than the bar or section | Remove notes, or divide them with `|`. Make the section longer |
| `TIME-0002` | It is shorter than the bar or section (warning) | Add notes or `_`, or use `loop` |
| `TIME-0003` | There is no note to hold before a `~` | Write a note, or use `_` |
| `TIME-0004` | The number, count or order of bars is wrong | Match `bar 3..4` and the bars inside it. Remove bars after `loop`. End each bar with `|` |
| `TIME-0005` | A length is too fine to be calculated exactly | Use simpler fractions |
| `TIME-0006` | A `pickup` overlaps a note of the section before (warning) | Shorten that note, or leave it as it is |

## Mixing and plugins {#mix}

| Code | What happened | What to do |
|---|---|---|
| `GRAPH-0001` | The sound would come back to where it was | Remove one `send` or `duck` |
| `PLUGIN-0001` | This version cannot do it yet | Write it another way |
| `ASSET-0001` | A module or plugin was not found | Check its [place and name](lang-import.md) |

## Too much {#limits}

| Code | What happened | What to do |
|---|---|---|
| `LIMIT-0001` | A number is too large | Use a smaller one |
| `LIMIT-0002` | Too many `{ }` or `( )` inside each other | Divide it with `let` |
| `LIMIT-0003` | Too many bars, notes or sections, or too many values inside a macro | Repeat fewer times, or use a smaller range |

## Related pages {#related}

- [Correct errors and warnings](mistakes.md): how to find them on the screen
- [Create a macro](make-macro.md#trouble): common errors in macros
