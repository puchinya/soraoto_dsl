// Small songs to hear one note, one drum or one plugin.
import type { File } from "../../../engine/compiler/ast.ts";
import { effectsOf, soundOf } from "../edit/mix.ts";
import { itemOf } from "../edit/settings.ts";
import { textOf } from "../edit/text.ts";
import { channelOf, channelsOf, nameOf } from "../edit/tree.ts";

/** A song, and the beat and the seconds to play of it. */
export interface Trial { source: string; beat: number; seconds: number }
const LOW = 21, HIGH = 108, NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"];
/** Notes that never sound together: two bars for each. */
const APART = 8;
const PITCHES = Array.from({ length: HIGH - LOW + 1 }, (_, i) => `${NAMES[(LOW + i) % 12]}${Math.floor((LOW + i) / 12) - 1} | _ |`).join(" ");

const LEVEL = ["gain", "pan", "balance", "width"];
/** The sound, the level and the effects of a track, with what they need. */
function voice(source: string, file: File, name: string): string | null {
  let c = channelOf(file, name);
  const sound = soundOf(c), shared = sound?.kind === "path" ? channelsOf(file).find((x) => x.kind === "instrument" && nameOf(x) === sound.text) : undefined;
  if (shared) c = shared;
  const own = soundOf(c), base = !own && c.kind === "track" && c.base ? soundOf(channelOf(file, c.base.text)) : own;
  if (!base) return null;
  const needs = file.items.filter((i) => i.kind === "let" || i.kind === "macro" || i.kind === "import").map((i) => textOf(source, i)), effects = effectsOf(c).map((e) => textOf(source, e)), level = LEVEL.flatMap((name) => { const i = itemOf(c, name); return i?.kind === "setting" ? `  ${name}: ${textOf(source, i.value)}\n` : []; }).join("");
  return `${needs.join("\n")}\ntrack Try {\n  sound: ${textOf(source, base)}\n${level}${effects.length ? `  effects { ${effects.join("  ")} }\n` : ""}}\n`;
}
const song = (track: string, clip: string) => `title: "Try"\ntempo: 100\n${track}\nsection A {\n  Try { ${clip} }\n}\n`;
export function pitchTrial(source: string, file: File, track: string, pitch: number): Trial | null {
  const v = voice(source, file, track);
  return v && pitch >= LOW && pitch <= HIGH ? { source: song(v, `@1 ${PITCHES}`), beat: (pitch - LOW) * APART, seconds: 0.7 } : null;
}
/** A song without notes for the instrument of a track, for notes that come while it plays (spec §71.7). */
export function liveTrial(source: string, file: File, track: string): string | null { const v = voice(source, file, track); return v && song(v, "@1 _ |"); }
export function drumTrial(source: string, file: File, track: string, lanes: readonly string[], lane: string): Trial | null {
  const v = voice(source, file, track), at = lanes.indexOf(lane);
  return v && at >= 0 ? { source: song(v, `\n    @4\n${lanes.map((l, i) => `    ${l}: ${i ? `( _ | )*${2 * i} ` : ""}x... |`).join("\n")}\n  `), beat: at * APART, seconds: 0.8 } : null;
}
/** A sound or an effect of the list, with a short phrase. `imports` is the line that a plugin of the user needs. */
export function deviceTrial(text: string, kind: "instrument" | "effect", drums: boolean, imports = ""): Trial {
  const track = `${imports}track Try {\n  sound: ${kind === "instrument" ? text : "SoraotoSynth.concert_grand"}\n${kind === "effect" ? `  effects { ${text} }\n` : ""}}\n`;
  return { source: song(track, kind === "instrument" && drums ? "\n    @16\n    Kick:  x...x...x...x... |\n    Snare: ....X.......X... |\n    Hat:   x.x.x.x.x.x.x.x. |\n  " : "@8 c4 e g c5:3 _:2 |"), beat: 0, seconds: 2.4 };
}
