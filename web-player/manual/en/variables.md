# Reuse phrases with variables

Name a phrase or a setting, use it in many places, and change all of them at once.

## Make bars a variable {#make}

1. In the piano roll or the drum grid, drag along the bar ruler to choose bars.
2. Click :icon-definitions: **Variables** and choose “Make bars a variable”.
3. Enter a name and click **Make a variable**.

A band with the name of the variable appears over the bars.

## Put in a variable {#put}

1. Open the clip and right-click the bar where it should go.
2. Choose “Put in a variable”.
3. Choose the variable and the **First bar**, and click **Put in**.

## Change its content {#edit}

![Variables and macros, with the names on the left and the content and uses on the right](../figures/en/definitions.webp)

1. Open :icon-definitions: **Variables and macros** in the middle of the screen.
2. Choose the variable on the left. The right side shows its content and where it is used.
3. Rewrite the content and click **Apply**.

Every place that uses it changes. To change only one, right-click a note in that bar and choose “Change only bar …”.

## What can be a variable {#kinds}

Choose it from **New** under **Variables and macros**. Besides notes, drums, chords and lyrics, a variable can hold the settings of an instrument, a row of effects, or a value such as `-6db`.

In the source, `let` gives it a name, and `$` uses it.

```soraoto example=riff-variable
title: "A riff in a variable"
tempo: 116
key: E.minor

let riff = { @8 e2 e2 g2 e2 a2 g2 e2 d2 | }

track Bass { sound: SoraotoSynth.picked_bass  gain: -6db }
track Lead { sound: SoraotoSynth.pulse_lead  gain: -14db }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Bass { $riff*4 | }
  Lead { @2 e4 g4 | a4 b4 | e4 g4 | b4 d5 | }
}
```

`$riff*4` plays “riff” four times. Change one note of `riff`, and all four bars change.

To use it in several songs, move it to a [shared module](modules.md).
