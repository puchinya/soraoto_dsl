# Where a name can be used

How far a name reaches, and what a name that you write stands for.

## Example {#example}

```soraoto example=lang-names
title: "Where a name can be used"
tempo: 110
key: C.major

let low = c3
let line = { @8 $low $low g3 $low e3 $low g3 $low | }

track Bass { sound: SoraotoSynth.synth_bass }

section A 2 {
  Bass { loop { $line } }
}
section B 2 {
  let line = { @4 $low e3 g3 e3 | }
  Bass { loop { $line } }
}
arrangement { A B }
```

What you hear: eighth notes in A and quarter notes in B. Inside B, the `$line` of B counts.

## Names with and without a `$` {#dollar}

| Form | What it stands for |
|---|---|
| `$name` | A `let`, an argument, or a value that a block gets, such as `|$n|` |
| `name` | A track, bus, section, instrument, effect, macro, function or choice |

The two are separate, so `track low` and `let low` can both be there.

## The order to look for `$name` {#order}

The search goes from the inside out, and the first one found counts.

1. Arguments and `let` in the macro or block
2. `let` in the section
3. `let` outside everything in the song
4. `let` of an [imported module](lang-import.md)

- A `$name` inside a fragment is looked for from where the fragment is written, not from where it is used.
- If `section Chorus = Verse { }` has a `let` with the name of one in Verse, the copied parts use the new value, too.

## Kinds of names without a `$` {#kinds}

The place of a name without a `$` decides what kind is looked for.

| Place | What is looked for |
|---|---|
| The name of a part in a section | `track` |
| `name.item` (automation) | `track`, `group`, `bus`, `instrument` |
| `sound:` | Instruments, `instrument` |
| `effects { }` | Effects |
| `send { }` | `bus` |
| `duck { }` | `track`, `instrument`, `track.lane` |
| `arrangement { }`, `section B =` | `section` |
| After `|>` | Macros, stream operators |

## Names that must differ {#same}

- `track`, `group`, `bus` and `instrument` share one set of names.
- Two `section`, or two `macro`, need different names.
- So do two `let` in the same place.
- A `macro` cannot have the name of a standard macro, a built-in function or a stream operator.

## Related pages {#related}

- [let and fragments](lang-let.md): how to give a name
- [Signs, blanks and names](lang-lexical.md#names): the characters of a name
