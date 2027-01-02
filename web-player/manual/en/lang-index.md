# Index of words

The signs and words of Soraoto DSL, with their meaning and the page that explains them.

## Signs {#signs}

| Sign | Meaning | Page |
|---|---|---|
| `|` | End of a bar | [Notes](lang-notes.md#bars) |
| `|>` | Hands the performance on the left to the macro on the right | [Definition of a macro](lang-macro.md#places) |
| `|$n|` | Names of the values that a block gets | [Stream operators](lang-streams.md) |
| `||`, `&&`, `!` | Or, and, not | [Expressions and operators](lang-expressions.md) |
| `!mf`, `!0.8` | Velocity | [Notes](lang-notes.md#strength) |
| `@8` | Unit of length | [Notes](lang-notes.md#unit) |
| `:2` | Length, share | [Notes](lang-notes.md#duration) |
| `_` | Rest. In lyrics, holds. In `match`, anything else | [Notes](lang-notes.md#rest), [Lyrics](lang-lyrics.md#signs) |
| `~` | Holds a note. In a movement, stays at the value before | [Notes](lang-notes.md#rest) |
| `%` | The same bar again. In expressions, the remainder. After a number, percent | [Notes](lang-notes.md#bars) |
| `*4` | Number of times. In expressions, multiplies | [Notes](lang-notes.md#times) |
| `>`, `'` | Accent, staccato | [Notes](lang-notes.md#marks) |
| `#`, `b` | A semitone up, a semitone down | [Notes](lang-notes.md#pitch) |
| `[ ]` | A stack of notes. For values, a list | [Notes](lang-notes.md#stack), [Types and units](lang-types.md#literals) |
| `( … | )*4` | Repeats bars | [Notes](lang-notes.md#bars) |
| `$name` | A `let` or an argument | [Where a name can be used](lang-names.md#dollar) |
| `->` | Movement of a value. In a macro, the type of the result | [Automation](lang-automation.md#curves) |
| `=>` | A case of `match` | [Expressions and operators](lang-expressions.md) |
| `..` | A range | [Types and units](lang-types.md#literals) |
| `.` | An item. In drums, a rest. In lyrics, no words | [Drums](lang-drums.md#cells), [Lyrics](lang-lyrics.md#signs) |
| `x`, `X`, `g`, `o`, `c`, `r`, `f` | Steps of drums | [Drums](lang-drums.md#cells) |
| `//`, `/* */` | Comments | [Signs, blanks and names](lang-lexical.md#comments) |

## Pieces of a song and reserved words {#words}

| Word | Meaning | Page |
|---|---|---|
| `apply` | Macros for all performances of a track | [Definition of a macro](lang-macro.md#places) |
| `arrangement` | The order to play | [Arrangement](lang-arrangement.md) |
| `artist` | Artist | [Settings of the song](lang-song.md) |
| `audio` | Plays audio files | [Audio clips](lang-audio.md) |
| `bar` | Replaces given bars | [How a part is built](lang-parts.md#bar) |
| `bit_depth` | How fine the values are | [Settings of the song](lang-song.md) |
| `bus` | A channel that takes sound from sends | [Tracks and channels](lang-channels.md) |
| `chord` | All notes of the chord | [Chords](lang-chords.md#tones) |
| `chords` | The chords of a section | [Chords](lang-chords.md) |
| `comment` | Comment | [Settings of the song](lang-song.md) |
| `component` | Only reserved. Does not work yet | |
| `composer` | Composer | [Settings of the song](lang-song.md) |
| `copyright` | Copyright | [Settings of the song](lang-song.md) |
| `curve` | A fragment with the movement of a value | [Items of a note](lang-attributes.md#curve) |
| `drums` | A fragment with drums | [let and fragments](lang-let.md#kinds) |
| `duck` | Lowers the volume with another sound | [Sends and ducking](lang-routing.md#duck) |
| `dynamics` | Movement of the velocity | [Automation](lang-automation.md#dynamics) |
| `effects` | A row of effects | [Instruments and effects](lang-devices.md#effects) |
| `else`, `if` | Choose by a condition | [Expressions and operators](lang-expressions.md) |
| `export` | MIDI export: `export midi` | [Settings for export](lang-output.md#midi) |
| `free` | Notes off the grid | [How a part is built](lang-parts.md#free) |
| `from`, `import`, `plugin` | Bring in other files | [Bring in other files](lang-import.md) |
| `genre` | Genre | [Settings of the song](lang-song.md) |
| `group` | Brings tracks together | [Tracks and channels](lang-channels.md) |
| `humanize` | Small deviations of a track | [Tracks and channels](lang-channels.md#humanize) |
| `instrument` | An instrument to share | [Tracks and channels](lang-channels.md#shared) |
| `key` | The key. In the arrangement, transposes | [Settings of the song](lang-song.md#keys), [Arrangement](lang-arrangement.md) |
| `let` | Gives a name | [let and fragments](lang-let.md) |
| `loop` | Repeats up to the end | [How a part is built](lang-parts.md#loop) |
| `lyrics` | Lyrics | [Lyrics](lang-lyrics.md) |
| `macro` | Steps that change a performance | [Definition of a macro](lang-macro.md) |
| `master` | The channel of the whole song | [Tracks and channels](lang-channels.md) |
| `match` | Choose by a value | [Expressions and operators](lang-expressions.md) |
| `meter` | The time signature | [Settings of the song](lang-song.md), [Sections](lang-section.md#time) |
| `modulate` | Moves a control with an LFO or an envelope | [Modulation](lang-modulation.md) |
| `notes` | A fragment with notes | [let and fragments](lang-let.md#kinds) |
| `outputs` | Leads outputs of an instrument elsewhere | [Sends and ducking](lang-routing.md#outputs) |
| `pickup` | Plays right before the section | [How a part is built](lang-parts.md#pickup) |
| `render` | Audio export | [Settings for export](lang-output.md#render) |
| `return` | The result of a macro | [Definition of a macro](lang-macro.md) |
| `sample_rate` | Values per second in audio | [Settings of the song](lang-song.md) |
| `section` | A section | [Sections](lang-section.md) |
| `send` | Sends sound to a bus | [Sends and ducking](lang-routing.md#send) |
| `strum`, `tab` | Only reserved. Do not work yet | |
| `takes` | Plays the chosen parts of several takes | [Audio clips](lang-audio.md#takes) |
| `tempo` | The tempo | [Settings of the song](lang-song.md), [Sections](lang-section.md#time) |
| `title` | The name of the song | [Settings of the song](lang-song.md) |
| `track` | A track | [Tracks and channels](lang-channels.md) |
| `tuning` | The pitch of A4. For guitars and others, that of the strings | [Settings of the song](lang-song.md), [Ways to play each instrument](lang-performance.md#guitar) |
| `voice` | A voice | [How a part is built](lang-parts.md#voice) |
| `voicing` | How `chord` is laid out: `close`, `open` | [Chords](lang-chords.md#voicing) |
| `with` | Changes the fields of a note | [Expressions and operators](lang-expressions.md#with) |

## Settings and items {#settings}

| Words | Meaning | Page |
|---|---|---|
| `sound`, `performance`, `same_key` | Instrument, kind of instrument, equal keys | [Tracks and channels](lang-channels.md#items) |
| `gain`, `mute`, `pan`, `balance`, `width` | Volume, silence, position and width | [Tracks and channels](lang-channels.md#items) |
| `pre` | Sends the sound before its volume changes | [Sends and ducking](lang-routing.md#send) |
| `attack`, `release` | Speed of ducking | [Sends and ducking](lang-routing.md#duck) |
| `lfo`, `rate`, `phase`, `seed` | How to modulate | [Modulation](lang-modulation.md#lfo) |
| `envelope`, `attack`, `decay`, `sustain`, `release`, `trigger` | How to move with the notes | [Modulation](lang-modulation.md#envelope) |
| `multi`, `single` | Which notes start an envelope | [Modulation](lang-modulation.md#envelope) |
| `sine`, `triangle`, `saw`, `square`, `sample_hold` | Shapes of the wave | [Modulation](lang-modulation.md#shapes) |
| `linear`, `ease_in`, `ease_out`, `ease_in_out`, `step` | Easing | [Automation](lang-automation.md#easing) |
| `timing`, `velocity` | Size of the deviations | [Tracks and channels](lang-channels.md#humanize) |
| `gate`, `articulation`, `grace`, `pitch_curve`, `expression`, `pressure`, `timbre` | Items of a note | [Items of a note](lang-attributes.md#common) |
| `staccato`, `legato`, `tenuto`, `accent` | Names of ways to play | [Items of a note](lang-attributes.md#common) |
| `root`, `third`, `fifth`, `seventh`, `ninth`, `bass` | Notes from the chords | [Chords](lang-chords.md#tones) |
| `language`, `alignment`, `phoneme_alphabet` | Items of lyrics | [Lyrics](lang-lyrics.md#settings) |
| `source_start`, `source_end`, `length`, `reverse`, `mute`, `fade_in`, `fade_out`, `repeat`, `crossfade`, `duration`, `curve`, `source_tempo`, `stretch`, `transpose`, `formant` | Settings of audio clips | [Audio clips](lang-audio.md#settings) |
| `take`, `comp` | A take, and which take is heard where | [Audio clips](lang-audio.md#takes) |
| `format`, `normalize`, `dither`, `tail_limit`, `tracks`, `tap`, `dither_seed`, `deterministic_dsp` | Items for audio export | [Settings for export](lang-output.md#render) |
| `ppq`, `mpe` | Items for MIDI export | [Settings for export](lang-output.md#midi) |
| `state`, `files`, `slots` | The state of a plugin | [Bring in other files](lang-import.md#state) |

## Kinds of instruments and their items {#families}

| Kind | Items |
|---|---|
| [Pedals](lang-performance.md#pedals) | `sustain`, `sostenuto`, `una_corda`, `half_pedal` |
| [`guitar`](lang-performance.md#guitar) | `tuning`, `frets`, `string`, `fret`, `technique`, `bend_curve` |
| [`bass`](lang-performance.md#bass) | `tuning`, `frets`, `default_technique`, `string`, `fret`, `technique` |
| [`bowed_string`](lang-performance.md#bowed) | `tuning`, `max_position`, `string`, `position`, `finger`, `bow_direction`, `bow_pressure`, `bow_speed`, `vibrato` |
| [`wind`](lang-performance.md#wind) | `breath`, `growl`, `flutter`, `tonguing` |
| [`piano`](lang-performance.md#piano) | `finger` and the pedals |
| [`vocal`](lang-performance.md#vocal) | `language`, `phoneme_alphabet`, `phoneme_generation`, `lyric`, `reading`, `phoneme_offsets`, `breath`, `vibrato` |
| [`organ`](lang-performance.md#organ) | `manual`, `stops`, `expression`, `stop` |
| [`accordion`](lang-performance.md#accordion) | `manual`, `bellows_direction`, `bellows_pressure` |
| [`harp`](lang-performance.md#harp) | `range`, `string_index`, `technique`, `pedal.C`, `pedal.D`, `pedal.E`, `pedal.F`, `pedal.G`, `pedal.A`, `pedal.B` |
| [`pedal_steel`](lang-performance.md#pedal-steel) | `tuning`, `pedals`, `knee_levers`, `string`, `fret`, `active_pedals`, `active_knee_levers`, `pedal`, `knee` |
| [`note`](lang-performance.md#rules) | None |

## Functions, operators, macros and types {#callable}

| Kind | Names |
|---|---|
| [Built-in functions](lang-functions.md) | `step`, `linear`, `ease_in`, `ease_out`, `ease_in_out`, `root`, `bass`, `third`, `fifth`, `seventh`, `ninth`, `abs`, `min`, `max`, `clamp`, `lerp`, `float`, `int`, `rand`, `rand_range`, `rand_bool`, `tone`, `degree`, `close`, `open`, `tones`, `pitch_class`, `near`, `above`, `below`, `stack`, `steps`, `fingerings`, `fingering`, `note` |
| [Stream operators](lang-streams.md) | `map`, `filter`, `flat_map`, `enumerate`, `take`, `drop`, `merge`, `shift`, `window`, `group_by_time`, `fold`, `scan`, `sort_within_time`, `count`, `sum`, `rotate`, `sort`, `unique`, `min_by`, `ahead`, `hits` |
| [Standard macros](standard-macros.md) | `Humanize`, `Quantize`, `Swing`, `Transpose`, `Accent`, `Arpeggio`, `BassLine`, `WalkingBass`, `ChordVoicing`, `Rhythm`, `GuitarVoicing`, `GuitarStrum` |
| [Types](lang-types.md) | `UInt8`, `UInt16`, `UInt32`, `UInt64`, `Int8`, `Int16`, `Int32`, `Int`, `Int64`, `Norm`, `Velocity`, `Expression`, `Pan`, `Balance`, `Width`, `Float`, `Db`, `Hz`, `Time`, `Bpm`, `Semitone`, `Interval`, `Cent`, `BitDepth`, `BeatDuration`, `MusicalTime`, `MusicalDuration`, `Duration`, `Beat`, `Bool`, `String`, `Pitch`, `PitchClass`, `Chord`, `Notes`, `Performance`, `Chords`, `Stream`, `Range`, `List` |
| [Scales](lang-song.md#keys) | `major`, `minor`, `natural_minor`, `harmonic_minor`, `melodic_minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `major_pentatonic`, `minor_pentatonic`, `chromatic` |
| [Units](lang-types.md#units) | `db`, `hz`, `khz`, `s`, `ms`, `st`, `cent`, `bpm`, `bit`, `beat`, `bar` |

The names of controls are on the page of each [instrument](soraotosynth-controls.md) and [effect](eq.md). Those of drums are in [How to write drums](dsl-drums.md#lanes).
