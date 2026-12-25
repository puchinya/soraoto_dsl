// Tells whether an edit is safe before the song takes it.
import type { File } from "../../../engine/compiler/ast.ts";
import type { Diagnostic } from "../../../engine/compiler/index.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { type Change, patch, refuse } from "./text.ts";

const errors = (all: readonly Diagnostic[]) => all.filter((d) => d.severity === "error");
/** The first mistake that was not there before. Places move with an edit, so only what a message says counts. */
export function fresh(was: readonly Diagnostic[], now: readonly Diagnostic[]): Diagnostic | undefined {
  const left = new Map<string, number>(), key = (d: Diagnostic) => `${d.code} ${d.message}`;
  for (const d of errors(was)) left.set(key(d), (left.get(key(d)) ?? 0) + 1);
  return errors(now).find((d) => { const n = left.get(key(d)) ?? 0; left.set(key(d), n - 1); return n <= 0; });
}
/** The edited text. It is refused when it does not follow the grammar. */
export function applied(source: string, changes: readonly Change[]): string {
  const next = patch(source, changes), wrong = fresh(parse(source).diagnostics, parse(next).diagnostics);
  return wrong ? refuse("mistake", wrong.message) : next;
}
/** Several edits as one. Each works on what the last one left. */
export function inTurn(source: string, edits: readonly ((source: string, file: File) => readonly Change[])[]): Change[] {
  let next = source;
  for (const f of edits) next = patch(next, f(next, parse(next).file));
  let from = 0, to = source.length, end = next.length;
  while (from < to && from < end && source[from] === next[from]) from++;
  while (to > from && end > from && source[to - 1] === next[end - 1]) { to--; end--; }
  return source === next ? [] : [{ from, to, text: next.slice(from, end) }];
}
