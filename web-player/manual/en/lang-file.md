# How to read the reference

What a song in Soraoto DSL can contain, and how this reference shows it. If you are new to it, start with [the basics](dsl-song.md).

## What a song can contain {#top}

A song is one text made of the following. It needs at least one `section`. Everything else is optional.

| What to write | Contents | How many |
|---|---|---|
| `title`, `artist`, `composer`, `genre`, `copyright`, `comment`, `tempo`, `meter`, `key`, `tuning`, `sample_rate`, `bit_depth` | [Settings of the song](lang-song.md) | One each |
| `track`, `group`, `bus`, `instrument` | [Channels](lang-channels.md) | Any number |
| `master` | [The channel of the whole song](lang-channels.md) | One |
| `section` | [Sections](lang-section.md) | One or more |
| `arrangement` | [The order to play](lang-arrangement.md) | One |
| `let` | [Names for values and fragments](lang-let.md) | Any number |
| `macro` | [Steps that change a performance](lang-macro.md) | Any number |
| `import` | [Other files](lang-import.md) | Any number |
| `render`, `export midi` | [Settings for export](lang-output.md) | Any number of `render`, one `export midi` |

The order is free. You may use a name before the line that makes it.

## How forms are shown {#forms}

A box with a line on its left shows a form. It is not a song as it stands.

```syntax
section Name bars { … }
```

- Write `section` and `{ }` as they are.
- Replace `Name` and `bars` with your own name and value.
- `…` stands for contents that are left out.

A box without that line is a song that works, or a part of one. With the button by an example, you can open it as a song and play it.

## Values and types {#values}

Each setting takes a certain kind of value. The names and ranges of the kinds are in [Types and units](lang-types.md).

## Errors and warnings {#problems}

What is wrong is shown with its place as an error or a warning. You cannot export while there is an error. With warnings only, you can play and export. All kinds are in the [List of errors](lang-errors.md).

## Find a word {#find}

If you know the word or sign, look it up in the [Index of words](lang-index.md).
