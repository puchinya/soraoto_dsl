// Who may use the relay, and the credentials for it.
import type { Env } from "./env.ts";
import { periodStart } from "./period.ts";

export const TOTAL_CAP = 800e9, TTL = 3600;
const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** Traffic can go on for a while after the last credential, and is known a little later still. */
export const SETTLED = 2 * HOUR;

export type Server = { urls: string[]; username: string | null; credential: string | null };
export type Relay = { servers: Server[]; until: number | null; reason: string | null };
export type Code = { id: number; tag: string; cap: number; stopped: number | null; issued: number | null; since: number | null; checked: number | null; bytes: number };

export const STUN: Server[] = [{ urls: ["stun:stun.cloudflare.com:3478"], username: null, credential: null }];

export const settled = (c: Pick<Code, "issued" | "checked">) => c.issued === null || (c.checked ?? 0) >= c.issued + SETTLED;

/** What a sound server may know about its relay: why it cannot be used, and how much of the month is gone. */
export type Usage = { used: number; cap: number; until: number; checked: number | null };
export type Standing = { relay: string | null; usage: Usage | null };

/** Everything is looked up each time, so that stopping works at once. */
export async function standing(env: Env, room: string, now = Date.now()): Promise<Standing & { code: Code | null }> {
  const from = Number(env.PERIOD_DAY), period = periodStart(now, from);
  const [codes, states] = await env.DB.batch([
    env.DB.prepare("SELECT id, tag, cap, stopped, issued, since, checked, (SELECT COALESCE(SUM(bytes), 0) FROM usage WHERE code = codes.id AND day >= ?) AS bytes FROM codes WHERE room = ?").bind(period, room),
    env.DB.prepare("SELECT stopped, period, total, checked FROM state"),
  ]);
  const code = (codes.results[0] ?? null) as Code | null, all = states.results[0] as { stopped: number | null; period: string | null; total: number; checked: number | null };
  if (!code) return { relay: "none", usage: null, code };
  const why = () => {
    if (code.stopped || all.stopped) return "stopped";
    if ((all.checked ?? 0) < now - 30 * MINUTE) return "unknown";
    if (all.period === period && all.total >= TOTAL_CAP) return "total";
    if (!settled(code) && Math.max(code.checked ?? 0, code.since ?? 0) < now - HOUR) return "unknown";
    return code.bytes >= code.cap ? "code" : null;
  };
  // A code that rests is not looked up, because nothing can have been added.
  const usage = { used: code.bytes, cap: code.cap, until: Date.parse(periodStart(now, from, -1)), checked: settled(code) ? all.checked : code.checked };
  return { relay: why(), usage, code };
}

/** The same for whoever asks, without what only the broker needs. */
export async function status(env: Env, room: string): Promise<Standing> {
  try { const { relay, usage } = await standing(env, room); return { relay, usage }; } catch { return { relay: "unknown", usage: null }; }
}

/** A fresh credential, or `null` when TURN does not give one. */
export async function issue(env: Env, code: Code, room: string): Promise<Relay | null> {
  const now = Date.now(), until = now + TTL * 1000;
  let servers: Server[];
  // `AbortSignal.timeout` would keep the room awake after the answer.
  const late = new AbortController(), timer = setTimeout(() => late.abort(), 10_000);
  try {
    const r = await fetch(`${env.TURN_API}/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.TURN_KEY_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ ttl: TTL, customIdentifier: code.tag }),
      signal: late.signal,
    });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const { iceServers } = await r.json<{ iceServers: { urls: string[]; username?: string; credential?: string }[] }>();
    servers = iceServers.map(s => ({ urls: s.urls, username: s.username ?? null, credential: s.credential ?? null }));
  } catch { return null; } finally { clearTimeout(timer); }
  // Written down before it is handed over: what is not known here cannot be revoked.
  const names = servers.flatMap(s => s.username ? [s.username] : []);
  await env.DB.batch([
    // The code may have gone to another room in the meantime.
    ...names.map(n => env.DB.prepare("INSERT OR REPLACE INTO credentials (username, code, until, ended) SELECT ?, id, ?, CASE WHEN room = ? THEN NULL ELSE ? END FROM codes WHERE id = ?").bind(n, until, room, now, code.id)),
    env.DB.prepare("UPDATE codes SET since = CASE WHEN issued IS NULL OR COALESCE(checked, 0) >= issued + ? THEN ? ELSE since END, issued = ? WHERE id = ?").bind(SETTLED, now, now, code.id),
  ]);
  return { servers, until, reason: null };
}
