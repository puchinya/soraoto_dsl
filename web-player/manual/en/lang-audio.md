# Audio clips

`audio` inside a part plays audio files that were added to the song. For the way on the screen, see [Use audio files](audio-clips.md).

```syntax
audio { position "file" { setting: value  setting: value } }
```

## Example {#example}

```syntax
track Vocal { gain: -3db }

section Verse 4 {
  Vocal {
    audio {
      1.1 "audio/verse.wv" { gain: -2db  fade_in { duration: 5ms } }
      3.3+1/16 "audio/shout.wv"
    }
  }
}
```

To play this example, the song needs `verse.wv` and `shout.wv`. `Vocal` has no `sound`, so it plays only audio.

## Position and file {#place}

- The position is `bar.beat`, as in [`free`](lang-parts.md#free). It can be moved a little, as with `+1/16`.
- A clip begins inside the section. It may end after the section.
- The file is written as `"audio/name"`. You can use the same file as often as you like.
- Clips and notes at the same time are all added together.
- The same part can have bars of notes, `loop`, `voice` and so on.

## Settings {#settings}

| Setting | Meaning | If left out |
|---|---|---|
| `gain` | The volume | `0db` |
| `source_start` | Where to begin in the file | `0s` |
| `source_end` | Where to end in the file | The end of the file |
| `reverse` | `true` plays it backwards | `false` |
| `length` | The longest it may sound, such as `4bars` or `1/2` | To the end of the sound |
| `loop { … }` | Repeats a part of it | No repeat |
| `fade_in { … }`, `fade_out { … }` | Rises at the start, falls at the end | No fade |

They work in this order: the part of the file, `reverse`, `loop`, `length`, `gain`, fades.

## loop {#loop}

```syntax
loop { source_start: 1s  source_end: 3s  repeat: 4  crossfade: 5ms }
```

| Setting | Meaning | If left out |
|---|---|---|
| `repeat` | How many times it plays, with the first one. `infinite` goes on up to `length` | Always needed |
| `source_start`, `source_end` | What to repeat, as times in the file | All that is used of the file |
| `crossfade` | How long the end and the next beginning overlap. Up to half of what repeats | `0ms` |

`repeat: infinite` needs a `length`. What stands before and after the repeated part plays once.

## Fades {#fades}

| Setting | Meaning | If left out |
|---|---|---|
| `duration` | The length, up to how long the clip sounds | Always needed |
| `curve` | The shape: `linear`, `equal_power`, `ease_in` or `ease_out` | `linear` |

## Notes {#notes}

- The tempo, `key` and `transpose` do not change the speed or pitch of audio.
- `stretch`, `transpose` and `formant` do not work yet. Using one is an error.
- Macros do not change audio.
- A MIDI file does not have the audio.

## Related pages {#related}

- [How a part is built](lang-parts.md): what else can stand in the same `{ }`
- [Tracks and channels](lang-channels.md): volume and effects
