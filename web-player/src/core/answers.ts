// What the answers to an AI agent are made of.
import type { Diagnostic } from "../../../engine/compiler/index.ts";
import { type Made, errorsOf } from "./song.ts";
import { musical } from "./music.ts";

/** Characters of one answer. Agents may cut or refuse longer ones. */
export const LIMIT = 1500;
export const ROOM = 1100;
const MOST = 8;

export const text = (description: string) => ({ type: "string", description });
export const whole = (description: string) => ({ type: "integer", minimum: 1, description });
export const object = (properties: Record<string, object> = {}, ...required: string[]) => ({ type: "object" as const, properties, ...(required.length && { required }), additionalProperties: false as const });
/** Replacements in a text. */
export const EDITS = (description: string) => ({ type: "array", minItems: 1, description, items: object({ old_text: text("Text of the song, exactly as it is."), new_text: text("What to put there. Empty to delete it.") }, "old_text", "new_text") });
/** What kind of failure it is, whether the same call may work later, and what to do. An agent decides by these, not by the words of `error`. */
const CODES = {
  invalid_input: [false, "Correct the input as error says."],
  not_found: [false, "Use a name or number that error lists."],
  no_song: [false, "Call list_songs and open_song, or create_song."],
  song_has_mistakes: [false, "Call check_song, mend the song with edit_song, then call this again."],
  conflict: [false, "Call read_song again and make the change anew from what is there."],
  busy: [true, "Call it again soon."],
  user_plays: [true, "Wait until the user has stopped the song."],
  not_rendered: [false, "Call render_song first."],
  sound_not_kept: [false, "Call render_song again, then use the new number."],
  not_measurable: [false, "Leave this out, or choose what error names."],
  job_lost: [false, "Call render_song or measure_song again."],
  render_failed: [true, "Try once more. If it fails again, tell the user what error says."],
  failed: [true, "Try once more. If it fails again, tell the user what error says."],
  needs_user: [false, "Ask the user, then call it again."],
} as const satisfies Record<string, readonly [retry: boolean, next: string]>;
export type ErrorCode = keyof typeof CODES;
export interface Failure { error: string; code: ErrorCode; retry: boolean; next: string }
export const fail = (code: ErrorCode, error: string, next: string = CODES[code][1]): Failure => ({ error, code, retry: CODES[code][0], next });
/** Every answer that tells of a failure says of which kind. What has no kind yet is a wrong input. */
export function classed(out: object): object {
  const o = out as { error?: unknown; code?: unknown; created?: unknown; changed?: unknown; ok?: unknown };
  if (typeof o.error === "string") return o.code ? out : { ...out, ...fail("invalid_input", o.error) };
  return o.ok === false && (o.created === false || o.changed === false) ? { ...out, code: "song_has_mistakes", retry: false, next: "Correct what is listed and call this again. Nothing was changed." } : out;
}
export const cut = (s: string, most: number) => (s.length > most ? `${s.slice(0, most - 1)}…` : s);

/** As many as an answer has room for, and how many are left. */
export function some<T>(list: readonly T[], room = ROOM): { shown: T[]; more?: number } {
  const shown: T[] = [];
  for (const x of list) { room -= JSON.stringify(x).length + 1; if (room < 0 && shown.length) break; shown.push(x); }
  return { shown, ...(shown.length < list.length && { more: list.length - shown.length }) };
}
/** A part of a long list, from the place that the last answer named. */
export function page(name: string, list: readonly string[], from: unknown = 1, room = ROOM): Record<string, unknown> {
  const first = Math.max(1, Math.trunc(Number(from)) || 1), { shown, more } = some(list.slice(first - 1), room);
  return { [name]: shown, ...(more && { next_from: first + shown.length, more }) };
}
const mistakes = (list: readonly Diagnostic[]) => { const { shown, more } = some(list.slice(0, MOST).map((d) => ({ line: d.line, column: d.column, ...(!d.file.endsWith("/song.soraoto") && { file: d.file }), message: cut(d.message, 200) }))); return { list: shown, more: (more ?? 0) + Math.max(0, list.length - MOST) }; };
/** `apart`: what is about music is told elsewhere. */
export function report(made: Made, apart = false) {
  const errors = errorsOf(made), warnings = made.diagnostics.filter((d) => d.severity !== "error" && !(apart && musical(d))), wrong = mistakes(errors);
  return { ok: !errors.length, ...(errors.length && { errors: wrong.list, ...(wrong.more && { more_errors: wrong.more }) }), ...(warnings.length && { warnings: warnings.length, ...(!errors.length && { first_warnings: mistakes(warnings.slice(0, 3)).list }) }) };
}
