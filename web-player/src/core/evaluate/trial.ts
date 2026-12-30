// Songs that try a sound: the phrase of a track, or a fixed one. The open song does not change.
import { parse } from "../../../../engine/compiler/parser.ts";
import { removeUnfit, setSound } from "../../edit/mix.ts";
import { patch } from "../../edit/text.ts";
import { channelsOf, nameOf } from "../../edit/tree.ts";
import { MASTER } from "../../../../engine/compiler/mix.ts";
import { type Made, SONG, errorsOf } from "../song.ts";
import { type Range, barsOf } from "./places.ts";

const PHRASES = {
  low: "@8 c2 e g c3:3 _:2 |", middle: "@8 c4 e g c5:3 _:2 |", high: "@8 c6 e g c7:3 _:2 |", chord: "@1 [c3 g c4 e g] |",
  drums: "\n    @16\n    Kick:  x...x...x...x... |\n    Snare: ....X.......X... |\n    Hat:   x.x.x.x.x.x.x.x. |\n  ",
} as const;
export type Phrase = keyof typeof PHRASES;
export const PHRASE_NAMES = Object.keys(PHRASES) as Phrase[];
export const TRY = "Try";

/** The imports of the open song come along, as a sound may need one. */
export function phraseSong(source: string, sound: string, phrase: Phrase) {
  const { file } = parse(source), needs = file.items.filter((i) => i.kind === "import").map((i) => source.slice(i.from, i.to));
  return `${needs.join("\n")}\ntitle: "Try"\ntempo: 100\ntrack ${TRY} {\n  sound: ${sound}\n}\nsection A {\n  ${TRY} { ${PHRASES[phrase]} }\n}\n`;
}
/** The open song with another sound in one track. */
export function trackSong(source: string, track: string, sound: string) {
  const c = channelsOf(parse(source).file).find((x) => x.kind === "track" && nameOf(x) === track);
  return c && patch(source, setSound(source, c, sound));
}
/** The same without the curves that the other sound cannot use, or nothing when none is in the way. */
export function trackSongWithout(text: string, track: string, made: Made) {
  const { changes, gone } = removeUnfit(text, parse(text).file, track, errorsOf(made).filter((d) => d.file === SONG));
  return gone.length ? patch(text, changes) : undefined;
}
/** Only the notes of one track, and of these only what begins in some bars. A mute of the song does not count. */
export function alone(made: Made, track: string, range: Range): Made {
  const bars = barsOf(made.song).filter((b) => b.bar >= range.from && b.bar <= range.to), from = bars[0].from, to = bars.at(-1)!.to, start = made.song.start.value, own = made.song.tracks.find((t) => t.name === track)!;
  const { clips: _, ...plan } = made.plan;
  return {
    ...made, mutes: new Map(), rest: 0,
    song: { ...made.song, tracks: [{ ...own, clips: [], events: own.events.filter((e) => e.start.value - start >= from - 1e-6 && e.start.value - start < to - 1e-6) }] },
    plan: { ...plan, tracks: plan.tracks.map((t, i) => ({ ...t, notes: made.tracks[i] === track ? t.notes.filter((n) => startOf(n) >= from - 1e-6 && startOf(n) < to - 1e-6) : [] })) },
  };
}
const startOf = (note: Made["plan"]["tracks"][number]["notes"][number]) => note[0] as number;
export const isMaster = (c: { kind: string; name: string }) => c.kind === "master" || c.name === MASTER;
