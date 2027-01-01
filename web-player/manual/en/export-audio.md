# Export an audio file

Turn the finished song into a WAV, FLAC, WavPack or Opus file. This happens on your device. Only when you [save to Google Drive](export-audio.md#drive), the finished file goes to your own Google Drive.

## Export {#export}

1. Stop the song.
2. Check that **M** and **S** are off. They also change what is exported.
3. In the top bar, click :icon-export: **Save and export** and choose **Export audio**.
4. Set **Format** and the rest, and click **Export**.

![The screen that exports audio](../figures/en/export-song.webp)

The file goes from the start of the song until the last sound has faded. A cycle and the metronome are not in it.

For a file of each track, see [Export the tracks one by one](export-audio.md#stems).

## Choose the format {#format}

| Format | Sound | Good for |
|---|---|---|
| **WAV (not compressed)** | As it is | Music services, or finishing the song in other software |
| **FLAC (lossless)** | The same as WAV | Keeping the exact sound in a smaller file |
| **WavPack (lossless)** | The same as WAV | Making 32-bit audio smaller without changing it |
| **Opus (small file)** | Slightly different | Sending the song to somebody |

- Lossless means that opening the file gives exactly the sound of the WAV.
- If you do not know whether the other software opens FLAC or WavPack, choose WAV.
- With WAV, you can also choose **Compress as ZIP**. It puts the WAV into a ZIP that is easier to send. If you only want a smaller file, FLAC is smaller.
- MP3 and AAC are not supported.

## Save to Google Drive {#drive}

While you are [connected to Google Drive](sync.md#connect), the finished file can go there.

1. On the export screen, choose **Google Drive** under **Save to**.
2. Click **Export**.

The file goes to “Exports” in the folder “Soraoto”. A file with the same name is not replaced. You can edit and play while it is being sent.

If there is not enough space, or if you click **Stop**, the file is saved to this device instead.

## Choose the quality {#quality}

| Setting | What it does |
|---|---|
| **Sample rate** | 44.1 kHz for the same as a CD, 48 kHz for video |
| **Bit depth** | 16, 24 or 32 bits. 32 bits are floating point, and do not cut what is over 0 dBFS. FLAC has only 16 and 24 |
| **Normalize** | **Off** changes nothing. **Overload protection only** turns the whole song down only if it would distort. **On** turns it up or down until the loudest point is at −1 dBFS |

Opus always has 48 kHz and about 160 kbit/s. **Normalize** works for Opus, too.

## Put information about the song into the file {#info}

Music players can show the title, artist, composer, genre, copyright and comment of a file.

1. Write them under [About the song](song-settings.md#info) in :icon-song: **Song settings**.
2. On the export screen, choose FLAC, WavPack or Opus.
3. Under **About the song, for the file**, clear what you do not want in it. At first, everything that you wrote is selected.

A WAV does not carry them. When you export the tracks one by one, the title is “title - name of the track”.

## Use lossless sound of a sound server {#exact}

When the sound of [instruments on another computer](sound-server.md#phone) plays compressed, the export screen shows **Use lossless sound**. It is on again each time you open the screen.

When it is on, the sound comes again without loss before the file is made. Turn it off to save data and time. The file then has the same compressed sound that you hear.

## Keep your settings in the song {#settings}

![Audio export in the settings of the song](../figures/en/render.webp)

What you choose on the export screen is not kept in the song. To decide what is selected at first, add settings to the song. Without them, it is WAV with 48 kHz and 24 bits.

1. Open :icon-song: **Song settings**.
2. Under **Audio export**, click **Add export settings**.
3. Choose **Format**, **Sample rate**, **Bit depth** and others.

Some settings are only here.

| Setting | What it does |
|---|---|
| **Dithering** | **TPDF** hides the distortion of a lower bit depth under a very quiet noise. Choose **None** if another app will dither the file again. Opus has no dithering |
| **Longest audio tail** | The most time to wait for the last sound after the end of the song. Without it, 10 seconds. Write it like `3s` |

## Export the tracks one by one {#stems}

Each track and bus becomes a file of its own. Such files are called stems. All of them begin at the start of the song and have the same length, so they fit when you line up their beginnings in other software.

1. Stop the song.
2. Click :icon-export: **Save and export** and choose **Export tracks as audio**.
3. Choose what to export. At first, everything but the groups is selected.
4. Set **Format** (WAV, FLAC or WavPack), **Take the sound** and the rest, and click **Export**. You get one ZIP file.

![The screen that exports tracks as audio](../figures/en/stems.webp)

| Take the sound | What is in it | Good for |
|---|---|---|
| **Post fader (with effects, volume and pan)** | The sound as it is in the mix | Going on from the balance you have |
| **Pre fader (with effects)** | The sound before volume and pan | Keeping the sound and making a new balance |
| **Before the effects (instrument only)** | Only the instrument | Starting again with the effects |

- Buses, such as a reverb, become files of their own. Without the bus, its sound is missing.
- The effects of the master are in no file.
- A group becomes one file with all of its tracks. If you select these tracks as well, their sound is in two files.
- **M** and **S** do not count. A `mute` in the song does.
- **Normalize** changes all files by the same amount, so the balance between the tracks stays.
- A ZIP holds up to 4 GB. For more, choose fewer tracks, a lower bit depth or FLAC.

What you choose here is not kept in the song. To decide what is selected at first, add settings under **Audio export** in the **Song settings**, and write a list such as `[Drums, Bass]` in **Tracks for stems**.

## When it does not work {#trouble}

See [The song cannot be exported](not-exported.md). If it distorts, [set the loudness of the song](loudness.md).
