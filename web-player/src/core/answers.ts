// What the answers to an AI agent are made of.
import type { Diagnostic } from "../../../engine/compiler/index.ts";
import { type Made, errorsOf } from "./song.ts";

/** Characters of one answer. Agents may cut or refuse longer ones. */
export const LIMIT = 1500;
export const ROOM = 1100;
const MOST = 8;

export const text = (description: string) => ({ type: "string", description });
export const whole = (description: string) => ({ type: "integer", minimum: 1, description });
export const object = (properties: Record<string, object> = {}, ...required: string[]) => ({ type: "object" as const, properties, ...(required.length && { required }), additionalProperties: false as const });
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
export function report(made: Made) {
  const errors = errorsOf(made), warnings = made.diagnostics.filter((d) => d.severity !== "error"), wrong = mistakes(errors);
  return { ok: !errors.length, ...(errors.length && { errors: wrong.list, ...(wrong.more && { more_errors: wrong.more }) }), ...(warnings.length && { warnings: warnings.length, ...(!errors.length && { first_warnings: mistakes(warnings.slice(0, 3)).list }) }) };
}
