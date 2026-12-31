// Changes of a text. Whatever a change does not name stays as it is.
import type { Span } from "../../../engine/compiler/ast.ts";

export interface Change { from: number; to: number; text: string }
/** Why something cannot be done. The screen has the words for it. */
export type Reason = "gone" | "mistake" | "fragment" | "tone" | "full" | "outside" | "copied" | "taken" | "name" | "meter" | "repeat" | "silent" | "cannot" | "word" | "words" | "hold" | "long" | "recording";
export class Refused extends Error {
  readonly reason: Reason;
  readonly detail: string;
  constructor(reason: Reason, detail = "") { super(`${reason}${detail && `: ${detail}`}`); this.reason = reason; this.detail = detail; }
}
export const refuse = (reason: Reason, detail?: string): never => { throw new Refused(reason, detail); };

/** Changes in the order of the text. Two at one place stay in the order that they were given in. */
export const sorted = (changes: readonly Change[]) => changes.map((c, i) => ({ c, i })).sort((a, b) => a.c.from - b.c.from || a.c.to - b.c.to || a.i - b.i).map((x) => x.c);
export function patch(source: string, changes: readonly Change[]): string {
  let out = "", at = 0;
  for (const c of sorted(changes)) {
    if (c.from < at) throw new RangeError("changes overlap");
    out += source.slice(at, c.from) + c.text;
    at = c.to;
  }
  return out + source.slice(at);
}
/** Where a place of the old text is in the new one. */
export function moved(at: number, changes: readonly Change[], after = false): number {
  let by = 0;
  for (const c of sorted(changes)) {
    if (c.from > at || (c.from === at && !after && c.to === at)) break;
    if (c.to > at || (c.from === at && c.to === at)) return c.from + by + (after ? c.text.length : 0);
    by += c.text.length - (c.to - c.from);
  }
  return at + by;
}

export const textOf = (source: string, at: Span) => source.slice(at.from, at.to);
export const replace = (at: Span, text: string): Change[] => [{ from: at.from, to: at.to, text }];
export const insert = (at: number, text: string): Change[] => [{ from: at, to: at, text }];
/** The blanks before a place, but not the end of a comment. */
export function before(source: string, at: number): number {
  let from = at;
  while (from > 0 && /\s/.test(source[from - 1])) from--;
  const line = source.slice(source.lastIndexOf("\n", from - 1) + 1, from);
  return from < at && line.includes("//") && source.slice(from, at).includes("\n") ? source.indexOf("\n", from) : from;
}
/** Blanks at the start of the line of a place. */
export const indent = (source: string, at: number) => /^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", at - 1) + 1))![0];
/** Takes a thing out, with its whole line when nothing else is on it. */
export function strike(source: string, { from, to }: Span): Change[] {
  const start = source.lastIndexOf("\n", from - 1), end = source.indexOf("\n", to), last = end < 0 ? source.length : end;
  if (source.slice(start + 1, from).trim() || source.slice(to, last).trim()) return [{ from: /\S/.test(source[from - 1] ?? "x") ? from : before(source, from), to, text: "" }];
  return start < 0 ? [{ from: 0, to: Math.min(source.length, last + 1), text: "" }] : [{ from: start, to: last, text: "" }];
}
/** Puts lines before the end of a block `{ … }`. */
export function append(source: string, block: Span, text: string): Change[] {
  const line = source.lastIndexOf("\n", block.to - 1), pad = `${indent(source, block.from)}  `, body = text.replaceAll("\n", `\n${pad}`);
  // The brace that closes the block has a line of its own.
  if (line > block.from && !source.slice(line, block.to - 1).trim()) return insert(line, `\n${pad}${body}`);
  return [{ from: before(source, block.to - 1), to: block.to - 1, text: `\n${pad}${body}\n${pad.slice(2)}` }];
}
