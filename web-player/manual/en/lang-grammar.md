# The grammar

Every form of Soraoto DSL in one fixed notation. The other pages are usually enough. Use this one to check an exact form, or to make a tool that handles Soraoto DSL.

## How to read it {#signs}

`name = form ;` is one rule.

| Sign | Meaning |
|---|---|
| `"section"` | Characters to write as they are |
| A name in small letters | Another rule |
| A name in capital letters | [The form of a word](lang-grammar.md#tokens) |
| `A | B` | Either A or B |
| `[ A ]` | Optional |
| `{ A }` | Any number of times, also none |
| `( A )` | A unit |
| `~` | No blank can stand before the next word |

A song that follows the grammar can still have errors, such as an unknown name or a value outside its range.

## The song {#file}

::grammar file

## Settings and values {#settings}

::grammar settings

## Mixing {#mix}

::grammar mix

## let and types {#reuse}

::grammar reuse

## Sections and arrangement {#sections}

::grammar sections

## Notes and drums {#notes}

::grammar notes

## Chords, movements and lyrics {#chords}

::grammar chords

## Macros and expressions {#expressions}

::grammar expressions

## The form of a word {#tokens}

The names in capital letters are shown as regular expressions, as in JavaScript with the `u` flag. `{NAME}` puts in the form of another line. A word with `~=` cannot have a blank before it. The longest match at a place is read as one word.

::grammar tokens

## Related pages {#related}

- [How to read the reference](lang-file.md)
- [Signs, blanks and names](lang-lexical.md)
