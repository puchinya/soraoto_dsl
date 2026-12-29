// What an operator may do with the registration codes. Shared by the screen and the command.
import { hashCode, hex, newCode } from "./code.ts";
import { periodStart } from "./period.ts";

export const GB = 1e9, DAY = 86_400_000, UNUSED_DAYS = 30, DEFAULT_CAP = 10 * GB;
export type Query = { sql: string; values: (string | number)[] };
const query = (sql: string, ...values: (string | number)[]): Query => ({ sql, values });

/** What a code is known by. Only the operator sees it. */
export type Naming = { name: string; memo: string; fields: Record<string, string> };
export type Row = {
  id: number; name: string; memo: string; fields: string; created: number; expires: number; revoked: number | null; used: number | null; stopped: number | null;
  cap: number; issued: number | null; checked: number | null; today: number; month: number;
};
export type State = "deleted" | "revoked" | "stopped" | "used" | "expired" | "unused";

export const stateOf = (r: Pick<Row, "revoked" | "used" | "stopped" | "expires">, now: number): State =>
  r.revoked ? (r.used ? "deleted" : "revoked") : r.stopped ? "stopped" : r.used ? "used" : r.expires <= now ? "expired" : "unused";

export async function issue({ name, memo, fields }: Naming, cap: number, now: number) {
  const code = newCode(), tag = `c${hex(crypto.getRandomValues(new Uint8Array(8)))}`;
  return { code, expires: now + UNUSED_DAYS * DAY, query: query("INSERT INTO codes (hash, tag, name, memo, fields, created, expires, cap) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id", await hashCode(code), tag, name, memo, JSON.stringify(fields), now, now + UNUSED_DAYS * DAY, cap) };
}

/** Every code with its traffic of today and of the period. `from`: the day on which a period begins. */
export const list = (now: number, from: number) => query(
  `SELECT id, name, memo, fields, created, expires, revoked, used, stopped, cap, issued, checked,
     (SELECT COALESCE(SUM(bytes), 0) FROM usage WHERE code = codes.id AND day = ?) AS today,
     (SELECT COALESCE(SUM(bytes), 0) FROM usage WHERE code = codes.id AND day >= ?) AS month
   FROM codes ORDER BY id`, new Date(now).toISOString().slice(0, 10), periodStart(now, from));

// Each of these changes one code and returns its id, or nothing when there is no such code in the right state.
export const edit = (id: number, { name, memo, fields }: Naming) => query("UPDATE codes SET name = ?, memo = ?, fields = ? WHERE id = ? RETURNING id", name, memo, JSON.stringify(fields), id);
export const setCap = (id: number, cap: number) => query("UPDATE codes SET cap = ? WHERE id = ? AND revoked IS NULL RETURNING id", cap, id);
export const revoke = (id: number, now: number) => query("UPDATE codes SET revoked = ? WHERE id = ? AND used IS NULL AND revoked IS NULL RETURNING id", now, id);
export const stop = (id: number, now: number) => query("UPDATE codes SET stopped = ? WHERE id = ? AND room IS NOT NULL RETURNING id", now, id);
export const start = (id: number) => query("UPDATE codes SET stopped = NULL WHERE id = ? AND room IS NOT NULL RETURNING id", id);
/** Ends a sound server's registration for good. In one transaction. What it used stays, and its credentials are revoked in the next minute. */
export const remove = (id: number, now: number) => [
  query("UPDATE credentials SET ended = ? WHERE ended IS NULL AND code = (SELECT id FROM codes WHERE id = ? AND room IS NOT NULL)", now, id),
  query("UPDATE codes SET room = NULL, stopped = NULL, revoked = ? WHERE id = ? AND room IS NOT NULL RETURNING id", now, id),
] as const;

export const all = () => query("SELECT stopped, period, total, checked FROM state");
export const stopAll = (now: number) => query("UPDATE state SET stopped = ? RETURNING id", now);
export const startAll = () => query("UPDATE state SET stopped = NULL RETURNING id");
