# Enter chords and build a backing

From your chords, Soraoto can make piano, bass, arpeggios and more. When you change a chord, the backing follows.

## Enter chords {#enter}

![The chord editor with the bars, lengths, chords in the key, roots and kinds](../figures/en/chord-panel.webp)

1. In the Sections view, click where the row of the section meets the column **Chords**.
2. Choose a bar in the editor below.
3. Choose a chord **In the key**. It replaces the chosen chord of the bar, and you hear it. For any other chord, choose its **Root**, then click a **Kind**.

For another bass note, choose **Bass** first. This makes chords such as `C/E`.

You can also type chords such as `Am7` or `Dsus4` into the field. [[Enter]] goes to the next bar.

## Put several chords in one bar {#lengths}

Click **Add a chord**, then choose the next one. A bar takes up to four chords, which share it equally. Click a chord of the bar to choose it again. To change their lengths, use :icon-add: and :icon-less: below the chords, one beat at a time. As text, `C:3 G:1` means three beats and one beat.

| Button | What it does |
|---|---|
| **Clear** | Removes the chords of the bar |
| **Go on with the chord before** | Holds the chord of the bar before |
| **Loop the four bars before** | Copies four bars, at bars 5, 9, 13 and so on |

## Listen to the chords {#listen}

**Listen to the chords** plays the chords of the section from the beginning. The bar that sounds is marked. Click again to stop. Click a bar to hear only that bar.

With **Heard with**, you can choose the sound of a track of this song. The choice stays on this device and does not change the song. The usual sound is **Sound for hearing chords** in the [settings](settings.md#audio).

While the song plays, chords are not heard this way.

## Make an accompaniment from the chords {#make}

![Choosing the kind of accompaniment](../figures/en/accompany.webp)

What you hear while you enter chords is not part of the song. To hear the chords in the song, make an accompaniment.

1. In the chord editor, click **Make an accompaniment**. If there is one already, click **Add an accompaniment**.
2. Click the card of a kind. You hear the first four bars.
3. To lay out the chords in another way, choose a **Voicing**. The picture on the card changes, too.
4. Check **Track**. On a track with “replaces its clip”, the present content of the clip is lost.
5. Click **Make the accompaniment**.

| Kind | What it plays | Macros |
|---|---|---|
| **Piano, held** | Each chord once, held | ChordVoicing |
| **Piano, repeated** | The chord in quarter notes | ChordVoicing and Rhythm |
| **Pad** | Wide chords, held | ChordVoicing |
| **Guitar strumming** | Chords strummed string by string | GuitarVoicing and GuitarStrum |
| **Arpeggio** | The chord note by note | Arpeggio |
| **Bass, held** | The root of each chord, held | BassLine |
| **Bass, eighth notes** | The root in eighth notes | BassLine |
| **Walking bass** | A bass that walks from chord to chord in quarter notes | WalkingBass |

The accompaniments of the section are listed next to **Accompaniment** in the editor. Click one to open its clip.

You can also click ＋ in a cell without a clip in the table and choose **From the chords…**.

Cards marked “Yours” are macros of this song or of a shared module that need only the chords. See [Make a macro](make-macro.md).

## Change an accompaniment later {#change}

1. Click the clip of the accompaniment and open :icon-clip: **Clip** in the editor.
2. Choose another **Kind of accompaniment** or **Voicing**.

Macros that you added after it, such as Humanize, stay. One [[Mod+Z]] takes one change back.

| Voicing | How the chord is laid out |
|---|---|
| **Close** | Without gaps |
| **Open** | Spread out |
| **Drop 2** | The second note from the top goes down an octave |
| **Rootless** | Without the root. For seventh and ninth chords when there is a bass |
| **Shell** | Only the root, the third and the seventh |
| **With open strings** | The familiar shapes of a guitar |
| **Movable shape** | Without open strings, like a barre chord |

Change the rhythm and the range under **Macros** of the clip. See the arguments in [Standard macros](standard-macros.md#from-chords).

> [!TIP]
> The notes of a melody can follow the chords, too. See [Let a note follow the chord](note-details.md#tone).
