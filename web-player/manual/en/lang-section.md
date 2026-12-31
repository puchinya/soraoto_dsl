# Sections

A `section` holds the parts, chords, lyrics and movements of values for one passage, such as a verse or a chorus.

```syntax
section Name bars { … }
section Name = OtherSection { … }
```

## Example {#example}

```soraoto example=lang-section
title: "Sections"
tempo: 116
key: G.major

track Lead { sound: SoraotoSynth.soft_lead }
track Keys { sound: SoraotoSynth.ep_keys  gain: -6db }

section Verse 2 {
  chords { G | D | }
  Lead { @4 b4 d5 g4 b4 | a4:2 f#4:2 | }
  Keys { @2 loop { chord chord | } }
}
section Chorus = Verse {
  Lead { bar 2 { @4 a4 d5 f#5 a5 | } }
  Keys = Verse.Keys |> Transpose(12st)
}
section Ending 2 {
  tempo { 116 -> 70 | % | }
  chords = Verse.chords
  Keys { @1 loop { chord | } }
}
```

What you hear: in Chorus, the second bar of the melody and the height of the accompaniment change. In Ending, long chords slow down.

## What it can contain {#items}

| Form | Contents |
|---|---|
| `Lead { … }` | A [part](lang-parts.md): what a track plays |
| `Keys = Verse.Keys` | A [copy](lang-section.md#copy) of another part |
| `chords { … }` | The [chords](lang-chords.md) |
| `Vocal.lyrics { … }` | The [lyrics](lang-lyrics.md) |
| `Lead.gain: -2db`, `Lead.gain { … }` | [Automation](lang-automation.md) |
| `tempo: 90`, `tempo { … }`, `meter: 3/4` | [Tempo and time signature](lang-section.md#time) |
| `let name = value` | A [name](lang-let.md) for this section only |

A track has one part, and an item has one movement. A track without a part is silent.

## Number of bars {#bars}

Write it as in `section Verse 8 { }`. Without it, the section is as long as the longest of its parts, chords and movements. A `loop` has no length of its own, so it does not count.

- If a part is shorter than the section, the rest is silent, and there is a warning.
- If it is longer, that is an error.

## Tempo and time signature {#time}

```soraoto
tempo { 116 -> 70 | % | }
```

- `tempo: 90` holds for the section.
- `tempo { 116 -> 70 | … | }` changes little by little. It is written like any other [movement of a value](lang-automation.md#curves).
- `meter: 3/4` sets the time signature of the section. It cannot change inside a section.
- After the section, the settings of the song hold again.

## Make a similar section {#variant}

`section Chorus = Verse { }` copies everything in Verse, and replaces only what you write.

| What you write | Result |
|---|---|
| `Lead { … }` | Replaces the whole part of Lead |
| `Lead { bar 2 { … } }` | Replaces only bar 2. The macros on the first part still hold |
| `Keys { }` | Keys is silent |
| `chords { … }` | Replaces the chords. Parts written with `root` or `chord` follow the new ones |
| `Lead.gain: 0db`, `tempo: 90`, `let x = …` | Replaces only that item |
| Nothing | Stays as it was |

The number of bars is that of the first section, and you cannot write it. A copied section can be copied again.

## Copy a part {#copy}

| Form | What it copies |
|---|---|
| `Lead = Verse.Lead` | The part in another section |
| `Double = Lead` | The part of another track in this section |
| `chords = Verse.chords` | The chords of another section |
| `Keys = chords |> PianoVoicing(range: c3..c5)` | The chords. This needs a [macro](standard-macros.md#from-chords) that makes notes |

- Macros that the first part has after a `|>` come along.
- `apply:` and `humanize` of the first track do not. Those of the new track hold.
- `root` and `chord` follow the chords of the new place.
- You can change the copy with more `|>` after it.

## Related pages {#related}

- [Arrangement](lang-arrangement.md): put sections in order
- [How a part is built](lang-parts.md): what goes inside the `{ }`
