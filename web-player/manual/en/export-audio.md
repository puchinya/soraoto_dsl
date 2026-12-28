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
| **Bit depth** | 16 or 24 bits |
| **Normalize** | **Off** changes nothing. **Overload protection only** turns the whole song down only if it would distort. **On** turns it up or down until the loudest point is at −1 dBFS |
| **Dithering** | **TPDF** hides the distortion of a lower bit depth under a very quiet noise. Choose **None** if another app will dither the file again |
| **Longest audio tail** | The most time to wait for the last sound after the end of the song. Without it, 10 seconds. Write it like `3s` |

Opus always has 48 kHz and about 160 kbit/s. **Normalize** and **Longest audio tail** work for Opus, too.

## When it does not work {#trouble}

See [The song cannot be exported](not-exported.md). If it distorts, [set the loudness of the song](loudness.md).
