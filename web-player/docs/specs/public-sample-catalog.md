# Public sample catalog

The public Web Player song selector is data-driven by `public/songs/index.json`.

At the documentation-restructure baseline, the published catalog contains 22 entries:

- J-POP: 4
- Anime: 4
- Game Battle: 2
- Game Field: 2
- Techno: 4
- Jazz: 2
- Chopin: 4

The catalog file is the source of truth for the exact current list. This document defines publication
rules and provenance rather than duplicating every filename.

## Original modern samples

Modern-genre samples are original demonstration material. They may use broad genre production
vocabulary but must not copy a specific artist's protected melody, lyrics, or arrangement.

## Chopin material

The public Chopin category contains complete performance transcriptions of:

- Prelude in E minor, Op. 28 No. 4
- Prelude in A major, Op. 28 No. 7
- Prelude in C minor, Op. 28 No. 20
- Waltz in A minor, B. 150

The compositions are public-domain works. The three Op. 28 preludes were cross-checked against
public-domain Mutopia Project editions; the B. 150 note/rhythm data was checked against a complete
57-measure public-domain MusicXML edition used by the project.

The preludes carry only Chopin's own pedal marks (CC 64). Positions come from the Fryderyk Chopin
Institute's encodings of the 1839 first editions and were compared by eye with Chopin's engraver's
manuscript in the Online Chopin Variorum Edition:

- No. 4: measure 17, and measure 18 from beat 2.
- No. 7: throughout; the last mark has no release, so it holds to the end.
- No. 20: one mark on the last beat of measure 12, without release. It is in the manuscript and the
  French edition, not in the German one.
- Waltz B. 150: no pedal added. The manuscript could not be viewed, and the critical notes read do
  not say whether it has pedal marks.

The `.soraoto` files are performance transcriptions. Engraving-only page-layout information is not
part of the playback DSL.
