# Your first song 2: Chords and bass

Choose four chords, and let soraoto make a piano part and a bass from them.

## Enter the chords {#chords}

![The chord editor with C, G, Am and F](../figures/en/chords.webp)

1. In the table of sections, click the ＋ in the row “A” and the column **Chords**.
2. In the editor below, click bar 1, then click “C” next to **In the key**.
3. In the same way, put “G” in bar 2, “Am” in bar 3 and “F” in bar 4.
4. Click bar 5, then **Loop the four bars before**.

Chords alone make no sound. The next steps make sound from them.

## Make a piano part from the chords {#piano}

![“From the chords” in the clip editor](../figures/en/from-chords.webp)

1. Click the ＋ in the row “A” and the column “Keys”.
2. Above the editor, click :icon-clip: **Clip**.
3. In **From the chords**, choose “PianoVoicing”.

The piano now plays the chords in “Keys” of “A”.

## Add a bass track {#bass}

1. Click :icon-add: **Add a track** at the top right of the table of sections.
2. Set **Name** to “Bass”, choose “round bass” under **Bass**, and click **Add**.
3. Click the ＋ in the row “A” and the column “Bass”.
4. In :icon-clip: **Clip**, choose “BassRoot” in **From the chords**.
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
