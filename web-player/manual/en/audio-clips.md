# Use audio files

Put recordings of voices or instruments into a song and play them together with the tracks that have notes.

## Add a file {#add}

1. In the table of sections, right-click the place where the file should go and choose **Add an audio file**.
2. Choose the file.

The file goes to the start of the clip. You can also drag a file onto a cell of the table.

![A clip with audio, and its settings](../figures/en/audio-clip.webp)

For a track that has only audio, click :icon-add: **Add a track** and choose **Audio track** under **Sound**. A file can also go to a track with an instrument. The notes and the file then sound together.

## Files that work {#files}

| What | What works |
|---|---|
| Format | WAV, FLAC, WavPack |
| Channels | Mono or stereo |
| Sample rate | 8 to 192 kHz |
| Size of one file | Up to 50 MB |
| All files of a song | Up to 384 MiB in memory. That is about 17 minutes of stereo at 48 kHz |

- A WAV is turned into WavPack when you add it. That makes it smaller without changing the sound. Its name then ends in `.wv`. The 50 MB count after that.
- FLAC and WavPack files go in as they are.
- MP3 and AAC do not work. Turn them into WAV or FLAC in other software first.
- For the whole song, a file counts once however often it plays. A file that is not placed anywhere does not count.

## Change how a file plays {#settings}

Choose the clip and open :icon-clip: **Clip**. Under **Audio** are the settings of each file.

| Setting | What it does |
|---|---|
| **Position (bar.beat)** | Where it starts. `2.3` is the third beat of the second bar of the clip |
| **Gain** | The volume, such as `-3db` |
| **Start in the file**, **End in the file** | The part of the file to use, such as `0.5s` |
| **Fade-in**, **Fade-out** | How long it takes to rise at the start and to fall at the end |
| **Reverse** | Plays it backwards |
| **Loop** | How many times it plays. “For the whole length” goes on up to **Length** |
| **Length** | The longest it may sound, such as `4bars`. Empty means to the end of the sound |

The file itself does not change. To take it out of the clip, click **Remove**.

> [!CAUTION]
> Audio keeps its speed and pitch when you change the tempo or key. Set the tempo of the song to that of the file.

## Use a file again {#folder}

When you add a file, the folder “audio” appears below the song in the list on the left. Click a file to open its menu.

- **Place on a track**: plays the same file in another place, too.
- **Delete from the song**: removes the file from the song. This cannot be undone. Places that play it become errors.

When you delete a clip, its file stays in the folder. A duplicate of the song has the files, too.

## When a file is missing {#missing}

If you take only the text of a song to another device, its files are missing. Click the file in the folder “audio”, choose **Choose the same file again**, and choose the original file.

To give the song to somebody, [save it to a file](song-files.md#save). You get a ZIP file with the audio in it.

## Related pages {#related}

- [Export audio](export-audio.md): the files are part of what you export
- [How to write audio clips](lang-audio.md): in the text of the song
