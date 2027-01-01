# Add lyrics and let a voice sing

Give each note of a melody its word or syllable.

## Choose a voice {#voice}

| Instrument | How it sings |
|---|---|
| “vocal ah” of SoraotoSynth | A long “ah”. It does not speak the words |
| A singing instrument | Sings the words. Use [DiffSinger](diffsinger.md) in the browser, or [connect the sound server](sound-server.md) to use VOICEVOX |

You can add lyrics to the notes of any track. You can also write the melody and lyrics first and choose a singing instrument later.

## Enter lyrics {#enter}

![The piano roll in Singing, with the words on the notes](../figures/en/singing.webp)

1. Open the clip with the [notes of the melody](notes.md).
2. At the top left of the piano roll, click :icon-singing: **Singing**.
3. Double-click the first note and type its syllable.
4. Press [[Tab]] to go to the next note. [[Enter]] closes the field.

Notes that you have not filled in yet sing “la”.

To enter many at once, choose the first note and click **Enter many words**. Japanese goes to the notes letter by letter. In English, put blanks between the syllables.

| Text | Meaning |
|---|---|
| `-` | Holds the word before |
| `.` | A note without words |

## Give kanji a reading {#readings}

Write the reading in braces after the kanji. The reading goes to the singing instrument, and the kanji appear in the [lyrics on the screen](lyrics.md#show).

| Text | Notes |
|---|---|
| `空{そら}` | One note sings “sora” |
| `空{そ}{ら}` | Two notes sing “so” and “ra” |

A note shows the small reading above the kanji. A note with only a reading, such as `{ら}`, has a dotted line at its left edge.

Choose one note to change **Shown as** and **Reading** separately in the **Note details** at the right.

## Correct the place of the words {#shift}

If the words are off by one, choose the first note where they are wrong. [[Shift+Z]] moves the words one note later, and [[Shift+A]] one note earlier. All words after it move, too.

When you add, delete or move notes, the words stay with their notes.

## Show the lyrics while the song plays {#show}

When a song has lyrics, :icon-lyrics: **Lyrics** is at the bottom right of the screen. Click it to show the line that is sung and the next one at the bottom. They stay there in every view, such as the section table and the mixer. Click it again to hide them.

Click a line to move the playhead there. While nobody sings, three dots show how long it is until the next line.

### Show only the lyrics, large {#show-large}

![The view with the lyrics of the whole song](../figures/en/lyrics-view.webp)

Click :icon-full: **Open the lyrics view** at the right end of the lyrics. On a phone, it is under :icon-dots: **More**.

| Button | What it does |
|---|---|
| :icon-list: **Scroll all lines**, :icon-pair: **Two lines at a time** | Changes how the lines are shown |
| **Track** | Chooses one track or **All**, when two or more tracks sing |
| **Readings** | Shows or hides the readings |
| :icon-tag: **Show track names** | With **All**, also shows by name who sings |
| :icon-glitter: **Visual effects** | Moves the background with the song. The kind is chosen for you |
| :icon-full: **Full screen** | Fills the screen with the lyrics. [[Esc]] goes back |
| :icon-close: **Close the lyrics view** | Goes back to the view before |

### Decide where a line ends {#show-lines}

Put `|` in the lyrics to end a line there. `/` becomes the blank between two words. Without `|`, a line ends at a rest.

## Correct the timing of phonemes {#phonemes}

A phoneme is the smallest part of a sung sound, such as the “s” and the “a” of “sa”. You can make a consonant begin earlier, or let a vowel come later. This works only with a singing instrument whose phonemes can move, such as [DiffSinger](diffsinger.md) or VOICEVOX of the [sound server](sound-server.md).

1. In the [Automation/MIDI area](automation.md#lane) below the piano roll, choose **Phoneme timing**. If it is not in the list, the instrument cannot do it.
2. Once the sound is made, the names of the phonemes and the lines between them appear over the waveform.
3. Drag a line left or right. When you let go, the sound around it is made again.

A line is where the next phoneme begins. The phoneme before it ends there, too. If a rest follows the note, you can also move the end of its last phoneme. A consonant that sounds before the first bar is in the column at the left.

Words with a `?` could not be read by the instrument, so they are silent. Give kanji a reading.

A line that you moved has a dot, and a dotted line shows where it was. Double-click it or press [[Delete]] to put it back.

With the keyboard, [[← →]] chooses a line, and [[Shift+← →]] moves it by 5 ms.

When you change the word of a note, its offsets go away. If you change the instrument or the language and some offsets fit no phoneme any more, **Remove unused offsets** appears.

In text, this is [`phoneme_offsets`](lang-performance.md#vocal).

## Add a second verse {#verses}

1. Choose **Section settings** from ⋯ of the section.
2. Choose the same track again under **Track to add lyrics to**. This adds a field for the second verse.
3. Under **Arrangement** in :icon-song: **Song settings**, set **Verse** to 2 where the section comes the second time.

Choose which lyrics to edit with **Verse** above the piano roll.
