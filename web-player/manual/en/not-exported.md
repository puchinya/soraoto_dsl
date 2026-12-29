# Export does not work

What to do when an item in :icon-export: **Save and export** is gray, or when no file appears.

## An item is gray {#disabled}

| Item | When it is off |
|---|---|
| **Export MIDI** | The song plays, or it has errors. Stop it and correct the errors |
| **Export audio** | The song has errors, or this browser cannot play |

The bottom left of the screen shows the number of errors. On a phone held upright, the banner at the top shows it. Click it for a list. To see why a browser cannot play, read [There is no sound](no-sound.md#cannot-play).

## The file is not there {#file}

1. Open the list of downloads in your browser.
2. Look near the address for a sign that the browser blocked the download.
3. Check the free space of the device. WAV needs about 17 MB for each minute. FLAC is smaller with the same sound.

## The file sounds different {#different}

- Something is missing: check **M** and **S** of the tracks. They also affect exported audio, but not **Export tracks as audio**.
- The level differs: check **Normalize** on the export screen.
- The end of the reverb is cut: raise **Longest audio tail** in the same place.

Settings of the app, such as **Loudest level** and the **Metronome**, are not in exported audio.

## The MIDI file sounds different in another app {#midi}

A MIDI file has notes, not sound. The other app plays them with its own instruments. For GarageBand, choose **Export MIDI for GarageBand**.
