// The tokens of the language (spec §62.7). The parser asks for the token it expects, so the same characters
// can be a note in one place and a drum lane in another.

/** Lines `NAME = regex` of the specification, unchanged: `{NAME}` inserts an earlier line, `~=` touches the previous token. */
export const TERMINALS = String.raw`BOUNDARY = (?!\p{XID_Continue})
IDENT = [\p{XID_Start}_]\p{XID_Continue}*
RESERVED = (?:title|artist|composer|genre|copyright|comment|tempo|meter|key|tuning|sample_rate|bit_depth|import|render|export|track|group|bus|master|instrument|section|arrangement|macro|let|notes|drums|chords|lyrics|curve|effects|tab|strum|voicing|loop|bar|pickup|voice|free|audio|takes|humanize|apply|send|outputs|duck|modulate|return|if|else|match|with|chord|component|plugin|from|_){BOUNDARY}
LETTER = [a-g](?:##?|bb?)?
EASING = (?:ease_in_out|ease_in|ease_out|linear|step){BOUNDARY}
DIGITS = \d+(?:_\d+)*
UNIT_NAME = khz|hz|db|ms|s|st|cent|bpm|bit|bars?|beats?|%
STRING = "(?:[^"\\\x00-\x1f]|\\(?:["\\nrt]|u\{[0-9A-Fa-f]{1,6}\}))*"
PLUGIN_ID = [A-Za-z0-9][\w-]*(?:\.[\w-]+)*(?![\p{XID_Continue}.-])
NAME = (?!{RESERVED})(?!{LETTER}-?\d+{BOUNDARY}){IDENT}
KEY_NAME = (?!(?:apply|state|files|slots){BOUNDARY}){IDENT}
CLIP_KEY = (?!(?:warp|apply|state|files|slots){BOUNDARY}){IDENT}
WORD = {IDENT}
LANE = (?!{LETTER}{BOUNDARY}){NAME}
PATH = {NAME}(?:\.{IDENT})*
CONTROL = (?:(?:effects|send)\.)?{PATH}
TARGET = {NAME}(?!\.lyrics{BOUNDARY})(?:\.{IDENT})+
LYRICS_OF = {NAME}\.lyrics{BOUNDARY}
REF = \${IDENT}
NUMBER = {DIGITS}(?:\.{DIGITS})?(?:{UNIT_NAME})?{BOUNDARY}(?!/\d)
SIGNED = [+-]?{NUMBER}
FRACTION = \d+/\d+[dt]?{BOUNDARY}
INT = \d+{BOUNDARY}
BAR_RANGE = \d+(?:\.\.\d+)?{BOUNDARY}
POSITION = \d+\.\d+(?:[+-]\d+/\d+[dt]?)?{BOUNDARY}
KEY = [A-G][#b]?\.{IDENT}
PITCH = {LETTER}-?\d+{BOUNDARY}
PITCH_REL = {LETTER}(?:-?\d+)?{BOUNDARY}
TONE = (?:root|third|fifth|seventh|ninth|bass)(?:-?\d+)?{BOUNDARY}
ROOT = [A-G](?:[#b]|(?![#b]))
EXTENSION = (?:maj|M)(?:7|9|11|13)|6/9|13|11|9|7|6
CHORD_BODY = (?:min|m|dim|aug|maj)?(?:{EXTENSION})?(?:sus[24])?(?:add(?:11|13|2|4|6|9)|[b#](?:5|9|11|13))*
CHORD = (?:N\.C\.|{ROOT}{CHORD_BODY}(?:/{ROOT})?|[#b]?(?:VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i|[1-7]){CHORD_BODY}(?:/[#b]?(?:VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i))?)(?![\p{XID_Continue}#])
UNIT = @\d+[dt]?(?:\(\d+:\d+\))?(?![\p{XID_Continue}(])
STRENGTH = !(?:\d+(?:\.\d+)?|[mfp]+){BOUNDARY}
DURATION ~= :\d+(?:\.\d+|/\d+)?{BOUNDARY}
MARK ~= [>']
TIMES ~= \*\d+{BOUNDARY}
CELLS = [.xXgocrf]+(?![\p{XID_Continue}:])
LEVEL_NAME = (?!{EASING}){NAME}
EASE = {EASING}
COMPARE = ==|!=|<=|>=|<|>
FIELD ~= \.(?!\.){IDENT}
DATA_NUMBER = -?\d+(?:\.\d+(?:e-?\d+)?)?{BOUNDARY}
`;

export type Terminal =
  | "STRING" | "PLUGIN_ID" | "NAME" | "KEY_NAME" | "CLIP_KEY" | "WORD" | "LANE" | "PATH" | "CONTROL" | "TARGET" | "LYRICS_OF" | "REF" | "NUMBER" | "SIGNED" | "FRACTION" | "INT" | "BAR_RANGE" | "POSITION" | "KEY"
  | "PITCH" | "PITCH_REL" | "TONE" | "CHORD" | "UNIT" | "STRENGTH" | "DURATION" | "MARK" | "TIMES" | "CELLS" | "LEVEL_NAME" | "EASE" | "COMPARE" | "FIELD" | "DATA_NUMBER";
interface Token { name: string; re: RegExp; touches: boolean }

const sources: Record<string, string> = {}, tokens: Record<string, Token> = {};
for (const line of TERMINALS.trim().split("\n")) {
  const [, name, touches, source] = line.match(/^([A-Z_]+) (~?)= (.*)$/)!;
  sources[name] = source.replace(/\{([A-Z_]+)\}/g, (_, n) => `(?:${sources[n]})`);
  tokens[name] = { name, re: new RegExp(sources[name], "uy"), touches: !!touches };
}
export const terminal = tokens as Record<Terminal, Token>;

const BLANK = /(?:[^\S\uFEFF]+|\/\/[^\r\n]*)+/y;

/** End of the blanks and comments from `p`. Block comments nest; one without an end counts as text. */
export function skipBlank(s: string, p: number): number {
  for (;;) {
    const c = s.charCodeAt(p);
    if (c > 32 && c !== 47 && c < 128) return p;
    BLANK.lastIndex = p;
    if (BLANK.test(s)) p = BLANK.lastIndex;
    if (!s.startsWith("/*", p)) return p;
    let depth = 0, q = p;
    do {
      if (s.startsWith("/*", q)) { depth++; q += 2; } else if (s.startsWith("*/", q)) { depth--; q += 2; } else if (q++ >= s.length) return p;
    } while (depth);
    p = q;
  }
}
