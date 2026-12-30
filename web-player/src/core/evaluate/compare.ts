// The numbers of some bars beside those of others: what is there now, and by how much it differs. The two are never in one place.
import type { Row } from "./sound.ts";

const round = (x: number) => +x.toFixed(2);
/** What a row leaves out when it is 0. Any other value that one side lacks was not measured there. */
const NOUGHT = new Set(["per_bar", "at_once", "triplets_percent", "off_the_grid_percent", "mean_distance_from_grid_beats"]);
/** The name of a difference has the unit of a difference. */
export const deltaName = (name: string) => name.replace(/percent$/, "percentage_points").replace(/lufs$/, "lu").replace(/dbtp$/, "db");

/** `delta` is current minus reference, and null for what only one of them has. Where one side has nothing, it is null as a whole. Null when both have nothing. */
export function beside(label: Row, current: Row | null, reference: Row | null, nothing: string): Row | null {
  if (!current && !reference) return null;
  if (!current || !reference) return { ...label, current, reference, delta: null, reason: `${nothing} in the ${current ? "reference" : "current"} bars` };
  const value = (side: Row, k: string) => (typeof side[k] === "number" ? side[k] : NOUGHT.has(k) ? 0 : null), names = [...new Set([...Object.keys(current), ...Object.keys(reference)])].filter((k) => typeof (current[k] ?? reference[k]) === "number");
  return { ...label, current, delta: Object.fromEntries(names.map((k) => { const a = value(current, k), b = value(reference, k); return [deltaName(k), a === null || b === null ? null : k === "mean_distance_from_grid_beats" ? +(a - b).toFixed(3) : round(a - b)]; })) };
}
/** How large the largest difference of a row is. The middle of the spectrum is in Hz and would hide the others. */
export const largest = (row: Row) => (row.delta ? Math.max(0, ...Object.entries(row.delta).filter(([k]) => k !== "centroid_hz").map(([, v]) => Math.abs(Number(v)))) : -Infinity);
