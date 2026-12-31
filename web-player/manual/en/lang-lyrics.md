# Lyrics

`TrackName.lyrics` gives the notes of a track their words, one piece for each note.

```syntax
TrackName.lyrics number { item: value  "words" "words" }
```

## Example {#example}

```soraoto example=lang-lyrics
title: "Lyrics"
tempo: 92
key: C.major

track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "en-US" } }

section Verse 2 {
  Vocal { @8 c4 d e g a:2 g:2 | g4 e d c:2 _:3 | }
  Vocal.lyrics { "Walk ing down the riv er" "to the sea _" }
  Vocal.lyrics 2 { "Sing ing in the rain _|" "all day long _" }
}
arrangement { Verse Verse(lyrics: 2) }
```

What you hear: the same melody twice. This instrument sings only "ah", so the words are for the screen and the exported MIDI. To hear the words, use a singing [plugin](plugins.md) or an instrument of the [sound server](sound-server.md).

## How words are divided {#units}

There must be as many pieces as notes.

| What you write | Pieces |
|---|---|
| Letters, as in English | One for each run up to a blank: `"Hel lo"` is two |
| Hiragana, katakana and kanji | One for each character |
| Small kana such as `ゃ`, `ゅ`, `ょ`, `ぁ` | Go with the character before |
| `っ`, `ん`, `ー` | One each |
| Signs such as `,` and `!` | Go with the character before |

A blank only shows where to divide. It is not in the words on the screen.

## Special characters {#signs}

| Character | Meaning | Notes used |
|---|---|---|
| `_` | Holds the piece before it | One |
| `.` between blanks | A note without words | One |
| `/` | End of a word: `"Hel lo / world"` is shown as "Hello world" | None |
| `|` | End of a phrase | None |
| `今日{きょう}` | How to read kanji. It belongs to all kanji right before it | One |

`{きょう}` is sung on one note, however long it is. To divide it, write `今{きょ}{う}`. To show a `{` or `}` itself, write `{{` or `}}`.

## Which notes count {#slots}

- Each note or stack that starts to sound counts as one. `c4*3` is three.
- Rests and `~` do not count.
- Notes repeated by `loop` or `%`, and those in `pickup` and `free`, count, too.

## Items {#settings}

| Item | Value | Without it |
|---|---|---|
| `language` | A language such as `"en-US"` or `"ja-JP"` | `language` in `performance: vocal` |
| `voice` | The name of the [voice](lang-parts.md#voice) that gets the words. Needed if there are two or more | |
| `alignment` | `exact` makes a different number an error. `prefix` leaves the last notes without words if there are too few | `exact` |

Too many words are an error in both cases. `phoneme_alphabet`, for phonemes, does not work yet.

## The second verse {#verses}

`Vocal.lyrics 2 { … }` holds the second verse. Without a number, it is the first. `Verse(lyrics: 2)` in the arrangement sings the second. A track that has no second verse uses the first.

## Words on a note {#notes}

In a track with [`performance: vocal`](lang-performance.md#vocal), a note can have its own words, as in `c4{ lyric: "ah" }`. If there are both, those on the note count.

## Related pages {#related}

- [Add lyrics and let a voice sing](lyrics.md): how to enter them on the screen
- [Ways to play each instrument](lang-performance.md#vocal): breath and vibrato
