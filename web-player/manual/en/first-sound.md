# Your first song 4: Balance the sound

Balance the levels and add some reverb to finish the song.

## Balance the levels {#volume}

![The sliders and numbers under the tracks](../figures/en/volume.webp)

1. Click :icon-play: **Play** and adjust while the song plays.
2. Click **Volume** at the bottom left of the table to open it.
3. Move the slider under each track. You can also click the number and type a value in dB.
4. As a start, set “Keys” to -6, “Bass” to -3 and “Lead” to -4.

Decide which sound leads and turn the others down. To hear one track alone, click **S**.

## Add reverb to the melody {#reverb}

![The routing table, where Lead goes to Hall](../figures/en/send.webp)

1. In the Sections view, click the name of the column “Lead”.
2. Above the editor, click :icon-route: **Routing**.
3. In the table **All routing**, click the ＋ in the row “Lead” and the column “Hall”.
4. The ＋ turns into a number. A lower one gives less reverb, a higher one more.

“Hall” is a bus that every new song has. It makes the sound of a hall.

## Change the instrument {#preset}

1. Click the name of the column “Keys”, then :icon-sound: **Sound and effects** above the editor.
2. Choose another preset from the list beside the name of the instrument. If you do this while the song plays, you hear the difference at once.

> [!CAUTION]
> When **Peak** at the bottom right goes over 0 dB, the sound may distort. Turn down the loudest tracks.

## The song so far {#so-far}

If you followed every step, this is your song.

```soraoto example=first-song
title: "First song"
tempo: 100
meter: 4/4
key: C.major

track Keys { sound: SoraotoSynth.concert_grand  gain: -6db }
track Drums { sound: SoraotoDrums.pop }
track Bass { sound: SoraotoSynth.round_bass  gain: -3db }
track Lead { sound: SoraotoSynth.soft_lead  gain: -4db  send { Hall: -12db } }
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
  Lead {
    @2
    loop { e4 g4 | d4 g4 | c4 e4 | f4 a4 | }
  }
}
```

Go on with [Make a WAV file](first-export.md).
