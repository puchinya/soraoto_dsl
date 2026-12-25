// Colors the words of a line with the tokens of the compiler. The same characters mean different things in different
// places of a song, which only the parser knows, so this is a guess that needs no more than the line.
import { terminal } from "../../../engine/compiler/lexer.ts";

export type Kind = "comment" | "string" | "keyword" | "variable" | "note" | "chord" | "number" | "mark" | "property" | "name";
type Name = keyof typeof terminal | "RESERVED";

const words = terminal as Record<Name, { re: RegExp; touches: boolean }>;
/** The first that fits wins. */
const ORDER: [Kind, Name][] = [
  ["string", "STRING"], ["variable", "REF"], ["mark", "UNIT"], ["mark", "STRENGTH"], ["mark", "DURATION"], ["mark", "MARK"], ["mark", "TIMES"], ["property", "FIELD"],
  ["keyword", "RESERVED"], ["note", "PITCH"], ["note", "CELLS"], ["number", "FRACTION"], ["number", "NUMBER"], ["chord", "CHORD"], ["name", "NAME"],
];
const WORD = /[\p{XID_Continue}]+/uy, SETTING = /\s*:(?=\s)/y;

/** How many block comments are open at the start of the line, and after it. They nest. */
export interface Depth { depth: number }

/** The next piece of a line from `at`: its end and kind. Changes `state` where a block comment begins or ends. */
export function pieceAt(line: string, at: number, state: Depth): { end: number; kind: Kind | null } {
  if (state.depth || line.startsWith("/*", at)) {
    let p = at;
    do {
      if (line.startsWith("/*", p)) { state.depth++; p += 2; }
      else if (line.startsWith("*/", p)) { state.depth--; p += 2; }
      else p++;
    } while (state.depth && p < line.length);
    return { end: Math.min(p, line.length), kind: "comment" };
  }
  if (line.startsWith("//", at)) return { end: line.length, kind: "comment" };
  const touching = at > 0 && !/\s/.test(line[at - 1]);
  for (const [kind, name] of ORDER) {
    const { re, touches } = words[name];
    if (touches && !touching) continue;
    re.lastIndex = at;
    if (!re.test(line)) continue;
    const end = re.lastIndex;
    if (end === at) continue;
    SETTING.lastIndex = end;
    // `gain: -8db` names a setting, also where the name is a word of its own elsewhere.
    return { end, kind: kind !== "string" && /^\p{XID_Start}/u.test(line.slice(at)) && SETTING.test(line) ? "property" : kind };
  }
  WORD.lastIndex = at;
  return { end: WORD.test(line) ? WORD.lastIndex : at + (line.codePointAt(at)! > 0xffff ? 2 : 1), kind: null };
}
