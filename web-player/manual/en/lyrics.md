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

## Correct the place of the words {#shift}

If the words are off by one, choose the first note where they are wrong. [[Shift+Z]] moves the words one note later, and [[Shift+A]] one note earlier. All words after it move, too.

When you add, delete or move notes, the words stay with their notes.

## Correct the timing of phonemes {#phonemes}

A phoneme is the smallest part of a sung sound, such as the “s” and the “a” of “sa”. You can make a consonant begin earlier, or let a vowel come later. This works only with a singing instrument whose phonemes can move, such as [DiffSinger](diffsinger.md). VOICEVOX does not support it yet.

1. In the [Automation/MIDI area](automation.md#lane) below the piano roll, choose **Phoneme timing**. If it is not in the list, the instrument cannot do it.
2. Once the sound is made, the names of the phonemes and the lines between them appear over the waveform.
3. Drag a line left or right. When you let go, the sound around it is made again.

A line is where the next phoneme begins. The phoneme before it ends there, too. If a rest follows the note, you can also move the end of its last phoneme. A consonant that sounds before the first bar is in the column at the left.

A line that you moved has a dot, and a dotted line shows where it was. Double-click it or press [[Delete]] to put it back.

With the keyboard, [[← →]] chooses a line, and [[Shift+← →]] moves it by 5 ms.

When you change the word of a note, its offsets go away. If you change the instrument or the language and some offsets fit no phoneme any more, **Remove unused offsets** appears.

In text, this is [`phoneme_offsets`](lang-performance.md#vocal).

## Add a second verse {#verses}

1. Choose **Section settings** from ⋯ of the section.
2. Choose the same track again under **Track to add lyrics to**. This adds a field for the second verse.
3. Under **Arrangement** in :icon-song: **Song settings**, set **Verse** to 2 where the section comes the second time.

Choose which lyrics to edit with **Verse** above the piano roll.
