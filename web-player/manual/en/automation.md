# Change a sound over time

Fade in the volume, brighten a synth little by little, or move other values within a section.

## Choose what moves {#choose}

![An automation line with its points at both ends](../figures/en/automation.webp)

1. In the table of sections, click a clip of the track.
2. Open :icon-automation: **Automation**.
3. Under **Choose what moves**, choose the volume, pan, a send, or a control of the instrument or an effect.
4. Drag the points of the line up or down.

The left end is the start of the section, and the right end is its end. Lower the left end of the volume, for example, to fade in.

You can also right-click a knob and choose **Change it over time** to come here.

## Move a value with the notes {#lane}

![The curve of a filter below the piano roll](../figures/en/automation-lane.webp)

You can change the same curve below the piano roll. It lines up with the notes and beats, so you can shape the loudness of a voice or a filter to fit the notes.

1. Open the piano roll with :icon-notes: **Notes**. If the area below it is closed, click :icon-fold: **Automation/MIDI area** at the right end of its line. Click it again to close the area.
2. At the top of the area, choose what to move under **Parameter to show**. Those that have a curve are under **Automation set**, the others under **Automation not set yet**.
3. Click an empty place on the curve. This adds an automation point, and you can drag it right away.
4. Drag the points to change their time and value.

| To do this | Do this |
|---|---|
| Delete a point | Double-click it, or choose it and press [[Delete]] |
| Change the shape | Choose the point on the left and choose a **Curve** |
| Delete everything | Click :icon-trash: **Delete automation** |

- The time of a point follows **Snap** of the piano roll.
- The numbers at the left edge are the range of the parameter.
- The points at the start and the end of the section only change their value.
- What has nothing in between, such as on and off or a list of choices, is not here. Some switches are under **Choose what moves**, and the others are written in the [source](lang-automation.md).
- A curve that is written with a variable cannot be changed here. Click **Edit as text** to open :icon-automation: **Automation**.

With the keyboard, select the curve, then choose a point with [[← →]]. [[↑ ↓]] changes its value, and [[Shift+← →]] its time. [[Enter]] adds a point before the next one.

## Add points in between {#points}

“＋ Point” splits the last line in two, so that a value can go up and come back. “− Point” takes one away.

## Choose the shape {#shape}

| **Curve** | Movement |
|---|---|
| **Straight** | Changes at the same speed |
| **Slow start** | Changes most near the end. Good for a build-up |
| **Slow end** | Changes most at the beginning |
| **Slow at both ends** | Begins and ends smoothly |
| **Jump at the end** | Holds the value and changes at the end |

## Write values bar by bar {#text}

Click **Edit as text** to write the values of each bar. This example brightens a synth over four bars.

```soraoto example=filter-rise
title: "Brighter and brighter"
tempo: 124
key: A.minor

track Synth { sound: SoraotoSynth.supersaw_lead  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section Rise 4 {
  Synth { @8 a3 c4 e4 a4 e4 c4 a3 e3 | %*3 | }
  Synth.sound.filter_cutoff { 400hz -> 6khz ease_in }
}
```

The values only last for that section. In the next one, those of the track are back.
