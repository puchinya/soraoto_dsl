# Your first song 2: Chords and bass

Choose four chords, and let Soraoto make a piano part and a bass from them.

## Enter the chords {#chords}

![The chord editor with C, G, Am and F](../figures/en/chords.webp)

1. In the Sections view, click the ＋ in the row “A” and the column **Chords**.
2. In the editor below, click bar 1, then click “C” next to **In the key**.
3. In the same way, put “G” in bar 2, “Am” in bar 3 and “F” in bar 4.
4. Click bar 5, then **Loop the four bars before**.

You hear a chord when you click it, but it is not in the song yet. The next steps make an accompaniment from the chords.

## Make a piano part from the chords {#piano}

![“Piano, held” chosen as the kind of accompaniment](../figures/en/from-chords.webp)

1. Click the ＋ in the row “A” and the column “Keys”.
2. In the menu, choose **From the chords…**.
3. Click the card **Piano, held**. You hear the first four bars.
4. Click **Make the accompaniment**.

The piano now plays the chords in “Keys” of “A”.

## Add a bass track {#bass}

1. Click :icon-add: **Add a track** at the top left of the Sections view.
2. Set **Name** to “Bass”, choose “round bass” under **Bass**, and click **Add**.
3. Click the ＋ in the row “A” and the column “Bass”.
4. Choose **From the chords…**, click the card **Bass, held**, and click **Make the accompaniment**.
5. Click :icon-play: **Play** and listen.

> [!TIP]
> When you change a chord later, the piano and the bass follow.

## The song so far {#so-far}

If something went wrong, open this song and go on from here. Your own song stays as it is.

```soraoto example=first-chords
title: "First song"
tempo: 100
meter: 4/4
key: C.major

track Keys { sound: SoraotoSynth.concert_grand }
track Drums { sound: SoraotoDrums.pop }
track Bass { sound: SoraotoSynth.round_bass }
bus Hall { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 8 {
  chords { C | G | Am | F | C | G | Am | F | }
  Drums {
    @16
    loop {
      Kick:  x.......x....... |
      Snare: ....x.......x... |
      Hat:   x.x.x.x.x.x.x.x. |
    }
  }
  Keys = chords |> PianoVoicing(range: c3..c5)
  Bass = chords |> BassRoot(octave: 2)
}
```

Go on with [A melody](first-melody.md).
