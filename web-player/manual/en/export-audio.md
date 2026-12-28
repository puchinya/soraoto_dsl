# Export an audio file

Turn the finished song into a WAV or Opus file. This happens on your device, and the song is not sent anywhere.

## Export {#export}

1. Stop the song.
2. Check that **M** and **S** are off. They also change what is exported.
3. In the top bar, click :icon-export: **Save and export** and choose a format.

| Choose | Good for |
|---|---|
| **Export WAV** | Music services, or finishing the song in other software |
| **Export Opus (small file)** | Sending the song to somebody |
| **Export tracks as WAV** | Mixing in other software. See [Export the tracks one by one](export-audio.md#stems) |

The file goes from the start of the song until the last sound has faded. A cycle and the metronome are not in it.

## Choose the quality {#quality}

![WAV export in the settings of the song](../figures/en/render.webp)

A WAV file has 48 kHz and 24 bits unless you choose otherwise. To change it, add settings.

1. Open :icon-song: **Song settings**.
2. Under **WAV export**, click **Add export settings**.
3. Choose **Sample rate** and **Bit depth**.

| Setting | What it does |
|---|---|
| **Sample rate** | From 8 to 192 kHz. For the same as a CD, 44.1 kHz |
| **Bit depth** | 16, 24 or 32 bits. 32 bits are floating point, and do not cut what is over 0 dBFS |
| **Normalize** | **Off** changes nothing. **Overload protection only** turns the whole song down only if it would distort. **On** turns it up or down until the loudest point is at −1 dBFS |
| **Dithering** | **TPDF** hides the distortion of a lower bit depth under a very quiet noise. Choose **None** if another app will dither the file again |
| **Longest audio tail** | The most time to wait for the last sound after the end of the song. Without it, 10 seconds. Write it like `3s` |

Opus always has 48 kHz and about 160 kbit/s. **Normalize** and **Longest audio tail** work for Opus, too.

## Export the tracks one by one {#stems}

Each track and bus becomes a WAV file of its own. Such files are called stems. All of them begin at the start of the song and have the same length, so they fit when you line up their beginnings in other software.

1. Stop the song.
2. Click :icon-export: **Save and export** and choose **Export tracks as WAV**.
3. Choose what to export. At first, everything but the groups is selected.
4. Set **Take the sound** and the rest, and click **Export**. You get one ZIP file.

![The screen that exports tracks as WAV](../figures/en/stems.webp)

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
- A ZIP holds up to 4 GB. For more, choose fewer tracks or a lower bit depth.

What you choose here is not kept in the song. To decide what is selected at first, add settings under **WAV export** in the **Song settings**, and write a list such as `[Drums, Bass]` in **Tracks for stems**.

## When it does not work {#trouble}

See [The song cannot be exported](not-exported.md). If it distorts, [set the loudness of the song](loudness.md).
