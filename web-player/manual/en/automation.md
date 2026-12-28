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

track Synth { sound: SuperSynth.supersaw_lead  gain: -10db }
master { effects { Limiter { ceiling: -1db } } }

section Rise 4 {
  Synth { @8 a3 c4 e4 a4 e4 c4 a3 e3 | %*3 | }
  Synth.sound.filter_cutoff { 400hz -> 6khz ease_in }
}
```

The values only last for that section. In the next one, those of the track are back.
