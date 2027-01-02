# Use audio files

Put recordings of voices or instruments into a song and play them together with the tracks that have notes. You can also [record](recording.md) in Soraoto.

## Add a file {#add}

1. In the table of sections, right-click the place where the file should go and choose **Add an audio file**.
2. Choose the file. It can also be [in Google Drive](sync.md#pick).

The file goes to the start of the section. You can also drag a file onto a cell of the table.

Files can only go to audio tracks. If you add one to a cell of a track with an instrument, a new audio track is made and the file goes there. The first track stays as it is.

To make an empty audio track, click :icon-add: **Add a track** and choose one of these under **Sound**. An audio track cannot have notes.

| Kind | Good for |
|---|---|
| **Audio track (in sections)** | Loops, effects and other sounds that repeat with a section |
| **Audio track (linear: across the song)** | Recordings that go on over several sections, such as a voice. [How to use it](audio-clips.md#linear) |

## Arrange the clips {#arrange}

Choose a cell of an audio track in the table and open :icon-notes: **Audio**. The audio track editor takes the place of the piano roll. Each clip shows its waveform, stands where it starts and is as long as it sounds. Clips that sound at the same time are in separate rows.

![Clips in the audio track editor](../figures/en/audio-roll.webp)

| To do this | Do this |
|---|---|
| Move | Drag the name of the clip or the upper half of its waveform |
| Change the start or the end | Drag the left or right end of the clip |
| Duplicate | [[Alt+Drag]], or :icon-copy: **Duplicate** to put it in the next bar |
| Fade | Choose the clip and drag the round handle in an upper corner of the waveform inwards |
| Choose several | Drag a frame from an empty place, or add clips with [[Shift+Click]] |
| Add a file | Double-click an empty place, or drop a file there |
| Delete | Choose the clip and press [[Delete]] |

- Clips snap to the **Snap**. **Smart** gets finer as you zoom in. With [[Mod+Drag]] nothing snaps for that move.
- On a phone or tablet, one finger scrolls. To move a clip, tap it first and then drag its name.
- Click the ruler or an empty place to move the playhead. **Add an audio file** and pasting use the place of the playhead.
- :icon-low: **Lower rows** and :icon-tall: **Higher rows** change the height of the waveforms.
- On a track with sections, a clip starts inside the open section. To move it to another section, cut it and paste it there.
- Drag the right end of a clip with a loop to repeat it more or less often. Its left end does not move.
- If the clips come from the section that this one is based on, a change is made only in the open section.

## Place recordings across the whole song {#linear}

On a linear track, clips are not divided into sections. They stand at places counted from the start of the song. A recording that goes over the border of two sections stays one clip. When a section plays twice, each time can have its own recording, such as the words of the first and second verse.

- In the table of sections, the whole column is one cell. Click it to open the audio track editor with the whole song, in the order in which it plays.
- Above the clips are the names of the sections, and the bars counted from the start of the song.
- You edit clips as on other audio tracks. [Takes](audio-clips.md#takes) also go over the whole song.
- You can move clips in the [timeline](screen.md#timeline), too. On a phone or tablet, tap a clip to choose it and then drag it. Over other clips, one finger scrolls. Tap the name of another track to let go of the clip.
- A clip after the end of the song is dark and does not sound.

### When you change the order or the length {#linear-order}

When you change the arrangement or the bars of a section, the recordings move along. Recordings in a section that you take out, or in bars that you cut, leave the song. The files stay.

If you do not want that, click **Leave recordings in place** at the bottom of the screen. [[Mod+Z]] brings back the order or length together with the recordings.

Recordings do not move when you change the text of the source yourself.

### Turn a track into a linear one {#linear-convert}

1. Right-click the head of the track and choose **Turn into a linear track**. It is also in **Track settings**.
2. If takes or clips will leave the song, check how many, and click **Turn into linear**.

The sound does not change. Clips in a section that repeats become separate clips for each time. There is no way to turn a linear track back, so press [[Mod+Z]] if you change your mind.

## Edit the waveform {#edit}

You can keep, delete or change just a part of a clip. The file itself does not change, so you can always go back.

1. Drag over the lower half of the waveform to choose a range. With :icon-range: **Marquee** you can drag anywhere on the waveform. On a phone or tablet, switch to **Marquee** first, then drag with one finger and scroll with two.
2. Choose what to do in the bar above or in :icon-dots: **Functions**. A right-click opens the same menu.

| Function | What it does |
|---|---|
| :icon-trim: **Trim** | Keeps only the chosen range |
| :icon-split: **Split** | Splits the clip at both ends of the range |
| **Split at the playhead** | Splits the clip where the playhead is |
| :icon-join: **Join** | Makes one clip again from clips that follow each other. Choose two or more of them |
| :icon-trash: **Delete** | Deletes the chosen range and leaves a gap |
| **Delete and move** | Deletes the chosen range and closes the gap |
| **Crossfade** | Leads smoothly from one clip to another where the two overlap |
| **Normalize** | Makes the sound as loud as it can be without distortion |
| **Reverse** | Plays it backwards |
| **Mute** | Makes it silent. Choose it again to hear it |

- Without a range, **Normalize**, **Reverse** and **Mute** change the whole of the chosen clips.
- If you choose **Trim**, **Split** or **Delete and move** without a range, the bar above says what to do next. Drag over the range or click the place. Press [[Esc]] to cancel.
- Drag the chosen range to move only that part. [[Alt+Drag]] puts a copy of it there.
- With :icon-scissors: **Scissors**, a click splits the clip at that place.
- A very short fade is added where a sound is cut, so that it does not click.

### Remove silence {#silence}

This takes out the quiet places, such as those between the lines of a singer, and leaves clips with only the sound.

1. Choose one clip, then choose **Remove silence…** in :icon-dots: **Functions**.
2. What goes away gets dark. Move **Threshold** to decide how loud a sound must be to stay.
3. Click **Apply**.

![The preview before silence is removed](../figures/en/audio-clip.webp)

| Setting | What it does |
|---|---|
| **Threshold** | Anything below this level is silence |
| **Minimum time** | Shorter silence stays |
| **Pre-attack** | How much stays before a sound |
| **Post-release** | How much stays after a sound |

### Split at transients {#transients}

A transient is the moment a sound begins, such as the hit of a drum. Split a recording of drums or a guitar into one clip for each hit, then move the clips or change the level of some of them.

1. Choose one clip, then choose **Split at transients…** in :icon-dots: **Functions**. If you choose a range first, only that part is split.
2. Markers show where the clip will be split. With a higher **Sensitivity**, weaker sounds count too.
3. Click **Split**.

![Markers where the clip will be split](../figures/en/audio-transients.webp)

You can change the markers before you split.

| Action | What it does |
|---|---|
| Drag a marker | Moves it |
| Double-click the waveform | Adds a marker, or deletes the one under the pointer |
| Click between two markers, then :icon-play: **Listen** | Plays only that part |

A marker that you added or moved becomes a diamond. It stays when you change the sensitivity.

The split alone does not change the sound, except that the joins of a loop get a very short fade. To go back, press [[Mod+Z]], or choose all the pieces and click **Join**.

## Fix the timing of sounds {#warp}

Put a late hit on the beat, or change the feel of a recording. **Warp** moves a sound inside a recording to the left or right, and makes what is beside it longer or shorter. The pitch stays.

### Move one sound {#warp-one}

1. Click :icon-warp: **Warp** in the bar above. Thin lines show where sounds begin.
2. Click the sound in the lower half of the waveform. It gets a marker, and so do the sounds beside it.
3. Drag the marker. Nothing moves beyond the markers beside it.

![Markers of the warp, and how much longer or shorter each part is](../figures/en/audio-warp.webp)

An orange line shows a part that got longer, and a light blue line one that got shorter. The number compares its length with the original.

| Action | What it does |
|---|---|
| Click the upper half of the waveform | Adds only one marker |
| Drag a marker | Moves the sound to the **Snap** grid. With [[Mod+Drag]] it moves freely |
| [[Alt+Drag]] | Moves only the marker, not the sound |
| Double-click a marker | Deletes it, and the sound goes back |
| Right-click a marker, then **Back to its own timing** | Keeps the marker, and the sound goes back |

- The start and the end of the clip do not move.
- A sound moves only as far as the parts beside it stay 0.5 to 2 times as long.
- In a loop, each pass is moved in the same way.

### Put all sounds on the beat {#warp-all}

1. With :icon-warp: **Warp**, choose the clip.
2. Choose how fine the **Grid** is.
3. Click **Quantize**.

- A lower **Strength** keeps some of the original feel.
- With a higher **Sensitivity**, weaker sounds move, too.
- To quantize only a part, choose a range with :icon-range: **Marquee** first, then switch to **Warp**.
- Markers that you added are replaced.
- **Remove the warp** takes everything back.

## Choose the best of several takes {#takes}

A take is one of several recordings of the same place. Put the takes under each other and join their best parts into one. What you get is the comp.

1. Place the files on one audio track, at the same position.
2. Choose them all with [[Mod+A]], then choose **Pack into a take folder** in :icon-dots: **Functions**. Each row of clips becomes a take.
3. Drag over the part of a take that you want to use. The comp then plays that take there.

![A comp of the best parts of the takes](../figures/en/take-roll.webp)

| To do this | Do this |
|---|---|
| Use another take for a part | Click that part in the row of the take |
| Move the place where the take changes | Drag the border between two parts |
| Use one take for everything | Click the name of the take on the left |
| Silence a part | Choose the part and press [[Delete]] |
| Add a take | Click **Add a take**, or drop a file |
| Rename or delete a take | Click :icon-dots: of the take |
| Shift a take | Switch **Quick swipe comping** off and drag the row of the take |

- :icon-play: of a take plays only that take. :icon-play: in the bar above ([[Shift+Space]]) plays the chosen part of the comp.
- **Take details** on the right has the position of the part, the **Take gain** and the **Crossfade**. The gain is for the whole take. The crossfade is how long two takes overlap where one changes to the other.
- :icon-fold: **Hide the takes** leaves only the comp.
- To edit the waveform of the comp, choose **Flatten** in :icon-dots: **Functions**. The parts that are heard become normal clips. The rest leaves the song, but the files stay.
- If a cell has both takes and clips, **Takes** and **Clips** at the top choose which of them you edit.

## Listen to the clips alone {#listen}

:icon-play: **Listen** ([[Shift+Space]]) plays the clips without the other tracks. You hear the chosen range, or else the chosen clips, or the whole track if nothing is chosen.

- With :icon-loop: **Repeat what is listened to** on, it repeats until you stop it.
- You can edit while you listen, and hear the change at once.
- The effects and the volume of the track are heard, too. To play the song, press [[Space]].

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

Choose a clip in the audio track editor. Its settings are in **Clip details** on the right. :icon-inspector: opens and closes them. If you chose several clips, all of them change.

| Setting | What it does |
|---|---|
| **Position** | Where it starts. `2.3` is the third beat of the second bar of the section |
| **Length** | The longest it may sound, such as `2.5s` or `4bars`. Empty means to the end of the sound |
| **Gain** | The volume. Move the slider or type a value such as `-3db`. Double-click the slider for `0db` |
| **Mute** | Makes it silent |
| **Loop** | How many times it plays. “For the whole length” goes on to the end of the section |
| **Reverse** | Plays it backwards |
| **Fade-in**, **Fade-out** | How long it takes to rise at the start and to fall at the end |

While a range is chosen, gain, mute and reverse change only that range.

Click **Audio file** to see these settings.

| Setting | What it does |
|---|---|
| **File start**, **File end** | The part of the file to use, such as `0.5s` |
| **File tempo** | The tempo of the file. With it, the sound follows the tempo of the song |
| **Bars in the file** | How many bars the used part has. This works out the file tempo |
| **Time stretch** | How many times as long it gets, 0.5 to 2 |
| **Transpose** | Moves only the pitch, by semitones, such as `-2st`. From -12 to 12 |
| **Formant** | Makes a voice or an instrument deeper or brighter, by semitones. From -12 to 12 |
| **Loop start**, **Loop end** | The part of the file that repeats. Only for a clip with a loop |
| **Loop crossfade** | How long the sounds overlap where the loop starts again |

## Follow the tempo of the song {#tempo}

A drum loop, for example, can play at the tempo of the song. Its pitch stays.

1. Choose the clip, click **Audio file** on the right, and put the tempo of the file into **File tempo**.
2. If you do not know it, put the number of bars that the file has into **Bars in the file**.

When you change the tempo of the song, the audio follows. The beats fit also where the tempo changes inside the song.

- If the file begins with silence, set **File start** so that it begins on the first beat.
- 0.5 to 2 times as long is possible. Outside of 0.75 to 1.5 the sound easily gets rough, and a notice tells you.
- Use either **File tempo** or **Time stretch**, not both.
- The changed sound is made before it plays, which takes some seconds for a long file. If you change it during playback, the sound before goes on until the new one is ready.

> [!CAUTION]
> Audio without a **File tempo** keeps its speed when you change the tempo of the song. Audio also keeps its pitch when you change the key. Use **Transpose** of the clip for that.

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
