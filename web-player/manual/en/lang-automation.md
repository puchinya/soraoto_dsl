# Automation

In a section, volumes and controls can change over time.

```syntax
Name.item: value
Name.item { value | value -> value easing | … }
```

## Example {#example}

```soraoto example=lang-automation
title: "Automation"
tempo: 120
key: G.minor

track Lead {
  sound: SoraotoSynth.supersaw_lead
  gain: -12db
  effects { Delay { time: 1/8  mix: 0.1 } }
  send { Room: -20db }
}
bus Room { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section A 4 {
  Lead { @8 loop { g4 bb4 d5 g5 d5 bb4 g4 d4 | } }
  Lead.dynamics { p -> f }
  Lead.sound.filter_cutoff { 600hz -> 4khz ease_in | ~ | 4khz -> 1khz | ~ | }
  Lead.pan { @4 -0.5 0.5 -0.5 0.5 | %*3 | }
  Lead.effects.Delay.mix { 0.1:3 0.1 -> 0.4 }
}
section B 2 {
  Lead { @8 loop { g4 bb4 d5 g5 d5 bb4 g4 d4 | } }
  Lead.gain: -16db
  Lead.send.Room: -8db
}
```

What you hear: in A, the sound goes left and right while it gets louder and brighter. In B, it is softer, with more reverb.

## What can change {#targets}

| Form | What changes |
|---|---|
| `Lead.gain`, `.mute`, `.pan`, `.balance`, `.width` | Settings of the channel |
| `Lead.send.Room` | The amount sent to a bus |
| `Lead.sound.control` | A control of the instrument |
| `Lead.effects.Delay.control` | A control of an effect |
| `Lead.dynamics` | [The velocity of the notes](lang-automation.md#dynamics) |
| `Piano.sustain` and others | [Pedals](lang-performance.md#pedals) and ways to play an instrument |
| `tempo` | [The tempo](lang-section.md#time) |

- The first name can be a `track`, `group`, `bus` or `instrument`. It cannot be `master`.
- If `effects` has two effects with the same name, that is an error, because it is not clear which one is meant.
- Some controls cannot change while playing. The tables on the pages of instruments and effects say so.

## Movement of a value {#curves}

`Lead.gain: -16db` keeps one value for the whole section. A `{ }` can hold these.

| Form | Meaning |
|---|---|
| `-6db` | Stays at the value |
| `-12db -> -6db` | Moves in a straight line |
| `-12db -> -6db ease_in` | Moves with an [easing](lang-automation.md#easing) |
| `$level` | The value of a `let` |
| `~` | Stays at the value before. At the start, that of the channel |
| `:2`, `@8`, `%`, `( … | )*2` | As with notes |

The way you write it decides the lengths.

| How it is written | Lengths |
|---|---|
| No `|` at all | It takes the whole section. Numbers such as `:3` set the shares |
| With `|`, without `@` or `:` | Each bar is divided equally |
| With `|`, and `@` or `:` | Counted as with notes. Without an `@`, the unit is `@4` |

- A movement made with `let swell = curve { … }` is used as `Lead.gain: $swell`.
- If it is too short, the last value stays.
- After the section, the values of the channel come back.
- `true`, `false`, choices and whole-number controls cannot use `->`. Switch them as in `Lead.mute { true | false | }`.

## Easing {#easing}

| Name | Movement |
|---|---|
| `linear` | Always the same speed. This is used if nothing is written |
| `ease_in` | Starts slowly and gets faster |
| `ease_out` | Starts fast and gets slower |
| `ease_in_out` | Slow at the start and end |
| `step` | Keeps the first value, then changes at once at the end |

## The velocity of the notes {#dynamics}

`Lead.dynamics` takes signs such as `p` and `f`, or numbers from 0 to 1. Each note uses the value at its start and does not change while it sounds. Only a `track` can have it. If a note has a `!`, that counts.

## Related pages {#related}

- [Change a sound over time](automation.md): how to do it on the screen
- [Modulation](lang-modulation.md): repeat the same movement
