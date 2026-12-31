# Change a performance with macros

A macro changes the feel or the playing without rewriting the notes. You can adjust it or remove it at any time.

## Apply it to a clip {#clip}

![Swing added to the macros of a clip](../figures/en/macro-stages.webp)

1. Choose a clip and open :icon-clip: **Clip**.
2. Under **Macros**, choose one from **Add a macro**.
3. Change its values. An empty field uses the default.

Several macros work from the top down. Remove one with :icon-trash:, and the sound is as before. To apply a macro to all clips of a track, add it in **Track settings**.

## Choose by purpose {#purpose}

| What you want | Macro |
|---|---|
| A swinging rhythm | Swing |
| Less like a machine | Humanize |
| Move notes onto the beat | Quantize |
| Stress every n-th note | Accent |
| Move the pitch | Transpose |
| Strum a guitar | GuitarStrum |

For the arguments of all macros, with examples, see [Standard macros](standard-macros.md).

## Make a performance from chords {#chords}

Some macros, such as Arpeggio and BassRoot, make notes from chords. See [Make sound from the chords](chords.md#make).

This song makes a strummed guitar and a swinging arpeggio from its chords.

```soraoto example=strum-and-arpeggio
title: "Strum and arpeggio"
tempo: 96
key: G.major

track Guitar { sound: SoraotoSynth.acoustic_guitar  performance: guitar  gain: -6db }
track Bell { sound: SoraotoSynth.kalimba  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  chords { G | D | Em | C | }
  Guitar = chords |> GuitarVoicing(style: open) |> GuitarStrum(style: pop8)
  Bell = chords |> Arpeggio(rate: 1/8, order: up_down, octave: 5) |> Swing(amount: 0.4)
}
```

For the shapes of a guitar, set **Instrument** in **Track settings** to “Guitar”.

## Use a macro of your own {#own}

You can put several steps together under one name, or change notes in ways that the standard macros do not.

1. Open :icon-definitions: **Variables and macros** in the middle of the screen.
2. Choose “Macro” from **New**, and enter a name.
3. Change its content on the right, and click **Apply**.
4. Choose your macro from **Add a macro** of a clip.

[Create a macro](make-macro.md) explains what to write, starting with short examples.

## Turn the result into notes {#write}

To change the result note by note, click **Write out the notes** under :icon-clip: **Clip**.
