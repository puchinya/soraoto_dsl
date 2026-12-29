# Correct errors and warnings

While the source has an error, the last correct version keeps playing. Here are common errors and what to do.

## Find the place {#find}

1. Click “Errors: 1” or “Warnings: 1” at the bottom left of the screen. On a phone held upright, tap **See the list** in the banner at the top.
2. Click a line of the list to go to that place in the source.
3. If a line has **How to correct it**, click it to open the matching part of this page.

If you cannot find the cause, use :icon-undo: **Undo** until the error is gone.

## The beats do not fit {#beats}

The lengths of the notes in a bar do not add up to the meter.

- Too short: the rest is silent. Add notes, or add a rest with `_`.
- Too long: remove notes, or divide the bar with a vertical line.

In 4/4, a bar has 4 notes with `@4` and 8 with `@8`. `c4:2` counts as two.

## The number of bars does not fit {#bars}

The clip is not as long as its section. If it is shorter, the rest is silent. If it is longer, remove what is too much, or raise the [number of bars](sections.md#settings) of the section. To fill it, [repeat bars](repeats.md).

## The same name comes twice {#twice}

Two tracks, sections, variables or the like have the same name. Rename one of them. If something that may stand only once is there twice, delete one.

## A name is not found {#unknown}

There is no track, variable, sound or control with that name.

- A typing error: if the message says “Did you mean …?”, use that name.
- Capital letters: they count. `Drums` and `drums` are different names.
- Something that you deleted: delete the places that use it as well, or bring it back with :icon-undo: **Undo**.

## The first note has no octave {#octave}

The first note of a bar needs the number of its octave, as in `c4`. The notes after it may go without.

## Chords alone make no sound {#chords}

A track with only the chords does not play. Add a macro that makes notes, as in `chords |> PianoVoicing(range: c3..c5)`. On the screen, choose one under [From the chords](chords.md#make).

## Something is not used {#unused}

A variable is not used anywhere, or a section is not in the **Arrangement**. The song plays anyway. Delete it if you do not need it, or [add the section to the arrangement](sections.md#order).

## The words do not fit the notes {#words}

The lyrics need as many units as there are notes. In the source, `_` holds the word before, and `.` is a note without words. For words on only the first notes, write `alignment: prefix` before them. In :icon-singing: **Singing** in the piano roll, you see which note is wrong while you correct it.

## A bracket or bar line is missing {#open}

`{` needs `}`, and `(` needs `)`. A bar ends with a vertical line. Look at the lines before the error, too.

## An instrument or module cannot be loaded {#plugins}

- A plugin: [add it or switch it on](plugins.md).
- An instrument of the sound server: [connect the server](sound-server.md).
- A shared module: [check that it is not in the trash](modules.md#manage).

## Errors that are not here {#others}

All kinds are in the [List of errors](lang-errors.md).
