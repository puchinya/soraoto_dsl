# Audio clips

`audio` plays audio files that were added to the song. It stands in a part or [in a track](lang-audio.md#linear). For the way on the screen, see [Use audio files](audio-clips.md).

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
- In a part, a clip begins inside the section. It may end after the section.
- The file is written as `"audio/name"`. You can use the same file as often as you like.
- Clips at the same time are all added together.
- `audio` only works on a track without a `sound`, an audio track. On a track with a `sound` it is an error.

## In a track {#linear}

`audio` and `takes` can also stand inside a `track`. This makes it a linear track.

```syntax
track Vocal {
  gain: -3db
  audio {
    1.1 "audio/verse.wv"
    8.3 "audio/chorus.wv"
  }
}
```

- Bars are counted from the start of the song, in the order in which they play. A section that repeats counts each time.
- There can be one `audio` and one `takes`.
- A linear track has no `sound`, and no section can have a part for it.
- A clip may go over the border of two sections.
- A clip that begins after the end of the song gives a warning and does not sound. A place before the start of the song is an error.
- A linear track without any audio is written with `audio { }`.
- The places stay as written when you change the text of the arrangement. When you change it on the screen, [the recordings move along](audio-clips.md#linear-order).

## Settings {#settings}

| Setting | Meaning | If left out |
|---|---|---|
| `gain` | The volume | `0db` |
| `source_start` | Where to begin in the file | `0s` |
| `source_end` | Where to end in the file | The end of the file |
| `reverse` | `true` plays it backwards | `false` |
| `mute` | `true` makes it silent. Its place and settings stay | `false` |
| `length` | The longest it may sound, such as `4bars` or `1/2` | To the end of the sound |
| `loop { … }` | Repeats a part of it | No repeat |
| `source_tempo` | The tempo of the file. With it, the sound follows the tempo of the song | Does not follow |
| `stretch` | How many times as long it gets, 0.5 to 2 | `1` |
| `warp { … }` | Sets the beats on which sounds play | Nothing moves |
| `transpose` | Moves the pitch by semitones, `-12st` to `12st` | `0st` |
| `formant` | Makes a voice or an instrument deeper or brighter by semitones, `-12st` to `12st` | `0st` |
| `fade_in { … }`, `fade_out { … }` | Rises at the start, falls at the end | No fade |

They work in this order: the part of the file, `reverse`, `loop`, the change of its length, `transpose`, `formant`, `length`, `gain`, fades.

## Length and pitch {#stretch}

```syntax
audio { 1.1 "audio/drums.wv" { source_tempo: 100 } }
audio { 1.1 "audio/voice.wv" { stretch: 1.1  transpose: -2st  formant: 0.5st } }
```

- `source_tempo` and `stretch` change only the length, and `transpose` only the pitch.
- With `source_tempo` the beats fit also where the tempo of the song changes. The file itself needs a steady tempo.
- Write either `source_tempo` or `stretch`, not both.
- What follows the tempo of the song also gets 0.5 to 2 times as long at most. Anything else is an error. It sounds best from 0.75 to 1.5.
- Parts of a semitone work, too, as in `0.3st`.
- With `transpose` alone a voice keeps its character. `formant` changes that.
- The times of `loop` are times in the file. Fades and `length` count in the changed sound.

## warp {#warp}

Plays sounds of the file on the beats that you choose. [Fix the timing of sounds](audio-clips.md#warp) shows how to do this on the screen.

```syntax
audio { 1.1 "audio/drums.wv" { warp { 0.63s: 1/4  1.21s: 1/2  8s: 4/1 } } }
```

- On the left is a time in the file, and on the right a length from the start of the clip. Here the sound at 0.63 s plays on the second beat.
- Write both in the order in which they sound. With `reverse: true` the largest time comes first.
- The start of the clip does not move, and you do not write it.
- After the last marker the sound goes on at its own speed, or at that of `source_tempo` or `stretch`. To fix the end, write the time of the end, too.
- Each part between two markers gets 0.5 to 2 times as long at most. Anything else is an error.
- In a `loop` each pass is moved in the same way.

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

A clip that begins or ends in the middle of its file gets a fade of 3 ms there, so that the cut does not click. There is none where another clip goes on with the same sound right beside it. Write `0ms` for an end that should have no fade.

```syntax
audio { 1.1 "audio/drums.wv" { source_start: 1s  fade_in { duration: 0ms } } }
```

## Takes and the comp {#takes}

`takes` holds several recordings of the same place, and says which of them is heard where. To do this on the screen, see [Choose the best of several takes](audio-clips.md#takes).

```syntax
takes {
  take A { 1.1 "audio/vocal-1.wv" }
  take B { 1.1 "audio/vocal-2.wv" { gain: -2db } }
  crossfade: 20ms
  comp { 1.1 A  3.1 B  4.3 _  5.1 A }
}
```

- `take name { … }` has clips, written as in `audio`, with all the same settings.
- `comp` is a row of `place take`. That take is heard from there to the next place. `_` is silence.
- Nothing is heard before the first place. The last take goes on to the end of its sound.
- Where the take changes, the two overlap for the time of `crossfade`, with the place in the middle. It is `5ms` if you leave it out. With `0ms` they do not overlap.
- The `crossfade` gets shorter by itself when a part is too short for it.
- A part or a linear track has one `takes`. It can stand beside `audio`.
- Outside of `takes`, the words `take`, `comp` and `crossfade` are free to use as names.

## Notes {#notes}

- The tempo of the song does not change the speed of audio without `source_tempo`.
- The `key` of the song and transposing in the arrangement or a section do not change the pitch of audio.
- Macros do not change audio.
- A MIDI file does not have the audio.

## Related pages {#related}

- [How a part is built](lang-parts.md): what else can stand in the same `{ }`
- [Tracks and channels](lang-channels.md): volume and effects
