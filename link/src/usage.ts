// What runs every minute: revoking, and every fifth minute the usage of the relay.
import type { Env } from "./env.ts";
import { day, KEPT, periodStart } from "./period.ts";
import { SETTLED } from "./relay.ts";

/** The free plan allows 50 requests to the outside in one run. */
const REQUESTS = 48, AT_ONCE = 5, REVOKE = 40, CODES = 40, DAY = 86_400_000;

async function each<T>(all: T[], work: (x: T) => Promise<void>) {
  const left = [...all];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let x; (x = left.shift()) !== undefined;) await work(x); }));
}

export async function tend(env: Env, now: number) {
  const asked = await revoke(env, now);
  if (Math.floor(now / 60_000) % 5 === 0) await count(env, now, REQUESTS - asked);
}

/** Takes back the credentials of the rooms that were stopped, or lost their code to another. Returns how many requests it made. */
async function revoke(env: Env, now: number) {
  const { results } = await env.DB.prepare(
    `SELECT username FROM credentials JOIN codes ON codes.id = credentials.code
     WHERE until > ? AND credentials.revoked IS NULL AND (ended IS NOT NULL OR codes.stopped IS NOT NULL OR (SELECT stopped FROM state) IS NOT NULL) LIMIT ?`,
  ).bind(now, REVOKE).all<{ username: string }>();
  const done: D1PreparedStatement[] = [];
  await each(results, async ({ username }) => {
    try {
      const r = await fetch(`${env.TURN_API}/${env.TURN_KEY_ID}/credentials/${encodeURIComponent(username)}/revoke`, { method: "POST", headers: { authorization: `Bearer ${env.TURN_KEY_SECRET}` }, signal: AbortSignal.timeout(10_000) });
      await r.body?.cancel();
      // One that failed is tried again in the next minute.
      if (r.ok) done.push(env.DB.prepare("UPDATE credentials SET revoked = ? WHERE username = ?").bind(now, username));
    } catch { /* As above. */ }
  });
  if (done.length) await env.DB.batch(done);
  return results.length;
}

type Row = { sum: { egressBytes: number }; dimensions?: { datetimeHour: string } };

/** Only what is sent to a client is paid for. Each code is asked for alone, because the busy ones would blur the others. */
async function ask(env: Env, filter: string, hourly: boolean): Promise<Row[]> {
  const query = `{ viewer { accounts(filter: { accountTag: ${JSON.stringify(env.ACCOUNT_ID)} }) { callsTurnUsageAdaptiveGroups(limit: 1000, filter: { ${filter} }${hourly ? ", orderBy: [datetimeHour_ASC]" : ""}) { ${hourly ? "dimensions { datetimeHour } " : ""}sum { egressBytes } } } } }`;
  const r = await fetch(env.USAGE_API, { method: "POST", headers: { authorization: `Bearer ${env.USAGE_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(10_000) });
  const v = await r.json<{ data?: { viewer: { accounts: { callsTurnUsageAdaptiveGroups: Row[] }[] } }; errors?: unknown[] | null }>();
  const rows = v.data?.viewer.accounts[0]?.callsTurnUsageAdaptiveGroups;
  if (!r.ok || v.errors?.length || !rows) throw new Error("usage");
  return rows;
}

const dates = (from: string, to: string) => `date_geq: "${from}", date_leq: "${to}"`;

function perDay(env: Env, code: number, rows: Row[]) {
  const days = new Map<string, number>();
  for (const r of rows) { const d = r.dimensions!.datetimeHour.slice(0, 10); days.set(d, (days.get(d) ?? 0) + r.sum.egressBytes); }
  return [...days].map(([d, bytes]) => env.DB.prepare("INSERT OR REPLACE INTO usage (code, day, bytes) VALUES (?, ?, ?)").bind(code, d, bytes));
}

async function count(env: Env, now: number, requests: number) {
  const today = day(now), yesterday = day(now - DAY), period = periodStart(now, Number(env.PERIOD_DAY)), writes: D1PreparedStatement[] = [];
  // Every key of the account, since they share what is free.
  try {
    const [total, hours] = await Promise.all([ask(env, dates(period, today), false), ask(env, dates(yesterday, today), true)]);
    writes.push(...perDay(env, 0, hours), env.DB.prepare("UPDATE state SET period = ?, total = ?, checked = ?").bind(period, total.reduce((n, r) => n + r.sum.egressBytes, 0), now));
  } catch { /* It is unknown soon, and nothing is issued then. */ }
  const { results } = await env.DB.prepare("SELECT id, tag, checked FROM codes WHERE issued IS NOT NULL AND COALESCE(checked, 0) < issued + ? ORDER BY COALESCE(checked, 0) LIMIT ?")
    .bind(SETTLED, Math.min(CODES, requests - 2)).all<{ id: number; tag: string; checked: number | null }>();
  await each(results, async c => {
    // From where it was last known, in case the runs in between were missed.
    const from = day(Math.max(now - 30 * DAY, Math.min(now, c.checked ?? now) - DAY));
    try {
      const rows = await ask(env, `${dates(from, today)}, keyId: ${JSON.stringify(env.TURN_KEY_ID)}, customIdentifier: ${JSON.stringify(c.tag)}`, true);
      writes.push(...perDay(env, c.id, rows), env.DB.prepare("UPDATE codes SET checked = ? WHERE id = ?").bind(now, c.id));
    } catch { /* As above. */ }
  });
  writes.push(env.DB.prepare("DELETE FROM credentials WHERE until < ?").bind(now));
  // Once a day, since it reads the whole table.
  if (now % DAY < 300_000) writes.push(env.DB.prepare("DELETE FROM usage WHERE day < ?").bind(periodStart(now, Number(env.PERIOD_DAY), KEPT - 1)));
  await env.DB.batch(writes);
}
