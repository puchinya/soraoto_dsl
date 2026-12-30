// Makes the answer about one topic short enough to stand beside others, so that what was found is still told.
import { cut } from "../answers.ts";
import { deltaName } from "./compare.ts";
import type { Row } from "./sound.ts";

/** What goes first when there is too little room. */
const DETAILS = ["smallest_reported", "limits", "vowel_length_ms", "estimate", "not_measured", "no_pitch", "vibrato", "stands_out", "level_db", "vowel", "voiced_percent", "sound", "consonants", "pitch", "audible_percent", "how"];
/** What of a row matters most, where that is not simply what comes first. */
const MAIN: Record<string, readonly string[]> = {
  phrases: ["track", "phrase", "from", "beats", "highest", "ends_on", "line", "like"],
  melody: ["track", "section", "bars", "bar", "range", "highest", "semitones", "notes_per_bar", "rest_percent", "largest_leap"],
  motifs: ["track", "times", "at", "notes", "line"],
  tension: ["track", "bar", "beat", "note", "chord", "kind", "resolves_to", "resolves", "line"],
  harmony: ["found", "bar", "beat", "track", "note", "notes", "chord", "key", "line", "lines"],
  arrangement: ["tracks", "same_register_percent", "together_percent", "begin_together_percent", "closest_in_bars"],
  structure: ["section", "bars", "tracks", "notes_per_bar", "most_like", "same_notes_percent", "range"],
};
const SIDES = ["current", "reference", "delta"], TEXT = 60, SAID = 40;
const size = (x: unknown) => JSON.stringify(x).length;
const shorter = (row: Row, most: number): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" ? cut(v, most) : v]));

/** A row that keeps what matters most. Of a comparison, a value and its difference stay or go together. */
function brief(row: Row, main: readonly string[], room: number): Row {
  if (size(row) <= room) return row;
  row = shorter(row, TEXT);
  const inner = (k: string) => SIDES.includes(k) && row[k] !== null && typeof row[k] === "object", compares = SIDES.some((k) => k in row), fields = [...new Set(SIDES.filter(inner).slice(0, 1).flatMap((k) => Object.keys(row[k] as Row)))];
  const rank = (field: string, all: readonly string[]) => { const i = main.indexOf(field); return i < 0 ? main.length + all.indexOf(field) : i; }, own = Object.keys(row);
  const parts = own.flatMap((k): { k: string; sub?: string; at: number }[] => (inner(k) ? Object.keys(row[k] as Row).map((sub) => ({ k, sub, at: rank(k === "delta" ? fields.find((f) => deltaName(f) === sub) ?? sub : sub, fields) })) : [{ k, at: compares ? -1 : rank(k, own) }])).sort((a, b) => a.at - b.at);
  for (let most = parts.length; ; most--) {
    const kept = parts.slice(0, most), out: Row = {};
    for (const k of own) { const mine = kept.filter((p) => p.k === k); if (mine.length) out[k] = inner(k) ? Object.fromEntries(Object.entries(row[k] as Row).filter(([sub]) => mine.some((p) => p.sub === sub))) : row[k]; }
    if (most <= 1 || size(out) <= room) return out;
  }
}

/** A result within a room. It loses its last rows, then what is not a row, then what matters least of its one row. `shortened` tells that there is more, and `rows_in_all: 0` that nothing was found. */
export function fitted(out: Record<string, unknown>, room: number, about: string): Record<string, unknown> {
  if ("error" in out) return { ...out, error: cut(String(out.error), Math.max(60, room - 180)) };
  const rows = Array.isArray(out.rows) ? out.rows : [], all = rows.length + Number(out.more ?? 0), long = () => size(out) > room;
  if (!all) out = { ...out, rows: [], rows_in_all: 0 };
  // A list goes on with one topic alone, so the place where it would go on is of no use here.
  if (!long() && !out.more) return out;
  const { next_from: _, more: __, rows: ___, ...rest } = out, left: unknown[] = [...rows], drop = (keep: number) => { while (left.length > keep && long()) left.pop(); };
  out = { ...rest, rows: left, rows_in_all: all, shortened: true };
  drop(2);
  // Why nothing was found is all that such an answer has to tell.
  for (const key of DETAILS) if (long() && (all || key !== "not_measured")) delete out[key];
  drop(1);
  const squeeze = (least: number) => {
    if (!long() || !left.length) return;
    if (Array.isArray(left[0])) { const columns = out.columns as string[]; left[0] = Object.fromEntries(left[0].flatMap((v, i) => (v === "" || v === null ? [] : [[columns[i], v]]))); delete out.columns; }
    left[0] = brief(left[0] as Row, MAIN[about] ?? [], Math.max(least, room - (size(out) - size(left[0]))));
  };
  squeeze(110);
  const stays = ["rows", "rows_in_all", "shortened", "channel", "compared", ...(all ? [] : ["note", "not_measured"])];
  for (const key of Object.keys(out).reverse()) if (long() && !stays.includes(key)) delete out[key];
  squeeze(0);
  if (long() && left.length) out.omitted = cut(Object.values(left.pop() as Row).filter((v) => typeof v !== "object").join(" "), SAID);
  if (long() && !all && out.not_measured) out.not_measured = cut([out.not_measured].flat().join("; "), Math.max(SAID, room - size({ ...out, not_measured: "" })));
  return out;
}
