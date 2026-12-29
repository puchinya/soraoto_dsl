// The operator's screen for registration codes and the use of the relay. It shares only the database with the broker.
import { allowed, type Access } from "./access.ts";
import * as manage from "../manage.ts";
import { KEPT, periodStart } from "../period.ts";
import { TOTAL_CAP } from "../relay.ts";
import css from "./page.css";
import html from "./page.html";
import script from "./page.client.js";

interface Env extends Access { DB: D1Database; PERIOD_DAY: string; PLACE: string }

const HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
const text = (body: string | null, status = 200, type = "text/plain") => new Response(body, { status, headers: { ...HEADERS, "content-type": `${type}; charset=utf-8` } });
const json = (v: unknown, status = 200) => text(JSON.stringify(v), status, "application/json");

/** Something in the request is not right. */
class Wrong extends Error {}
const MOST = 32 << 10;

function string(v: unknown, most: number, needed = false) {
  if (typeof v !== "string" || v.length > most || (needed && !v.trim())) throw new Wrong();
  return v.trim();
}
function naming(v: Record<string, unknown>): manage.Naming {
  const { fields } = v;
  if (!Array.isArray(fields) || fields.length > 20) throw new Wrong();
  const pairs = fields.map(f => { if (!Array.isArray(f) || f.length !== 2) throw new Wrong(); return [string(f[0], 50, true), string(f[1], 500)] as const; });
  if (new Set(pairs.map(([k]) => k)).size !== pairs.length) throw new Wrong();
  return { name: string(v.name, 100, true), memo: string(v.memo, 2000), fields: Object.fromEntries(pairs) };
}
function cap(v: unknown) {
  if (typeof v !== "number" || !(v >= 0 && v <= TOTAL_CAP)) throw new Wrong();
  return Math.round(v);
}

export default {
  async fetch(request, env) {
    if (!await allowed(request, env)) return text("Forbidden", 403);
    const url = new URL(request.url), { DB } = env, now = Date.now(), from = Number(env.PERIOD_DAY);
    const run = ({ sql, values }: manage.Query) => DB.prepare(sql).bind(...values);
    if (request.method === "GET") {
      switch (url.pathname) {
        case "/": return text(html, 200, "text/html");
        case "/page.css": return text(css, 200, "text/css");
        case "/page.js": return text(script, 200, "text/javascript");
        case "/api/codes": {
          const [codes, states] = await DB.batch([run(manage.list(now, from)), run(manage.all())]);
          const s = states.results[0] as { stopped: number | null; period: string | null; total: number; checked: number | null }, period = periodStart(now, from);
          return json({
            place: env.PLACE, now, all: { stopped: s.stopped, checked: s.checked, used: s.period === period ? s.total : 0, cap: TOTAL_CAP },
            codes: (codes.results as manage.Row[]).map(({ fields, ...r }) => ({ ...r, fields: Object.entries(JSON.parse(fields)), state: manage.stateOf(r, now) })),
          });
        }
      }
      // 0 is the whole account.
      const m = /^\/api\/codes\/(\d{1,9})\/usage$/.exec(url.pathname);
      if (!m) return text(null, 404);
      const { results } = await DB.prepare("SELECT day, bytes FROM usage WHERE code = ? AND day >= ? ORDER BY day").bind(Number(m[1]), periodStart(now, from, KEPT - 1)).all<{ day: string; bytes: number }>();
      return json({ days: results, periods: Array.from({ length: KEPT }, (_, i) => periodStart(now, from, KEPT - 1 - i)) });
    }
    if (request.method !== "POST") return text(null, 405);
    // Another site can make the browser of the operator send something, but not this.
    if (request.headers.get("origin") !== url.origin || request.headers.get("content-type") !== "application/json") return text("Forbidden", 403);
    const change = async (q: manage.Query) => (await run(q).all()).results.length ? json({}) : json({}, 409);
    try {
      const body = await request.text();
      if (body.length > MOST) throw new Wrong();
      let v: Record<string, unknown>;
      try { v = JSON.parse(body); } catch { throw new Wrong(); }
      if (typeof v !== "object" || v === null) throw new Wrong();
      if (url.pathname === "/api/codes") {
        const made = await manage.issue(naming(v), cap(v.cap), now), row = await run(made.query).first<{ id: number }>();
        return json({ id: row!.id, code: made.code, expires: made.expires });
      }
      if (url.pathname === "/api/all") {
        if (typeof v.stopped !== "boolean") throw new Wrong();
        return await change(v.stopped ? manage.stopAll(now) : manage.startAll());
      }
      const m = /^\/api\/codes\/(\d{1,9})\/(edit|cap|revoke|stop|start|remove)$/.exec(url.pathname);
      if (!m) return text(null, 404);
      const id = Number(m[1]);
      switch (m[2]) {
        case "edit": return await change(manage.edit(id, naming(v)));
        case "cap": return await change(manage.setCap(id, cap(v.cap)));
        case "revoke": return await change(manage.revoke(id, now));
        case "stop": return await change(manage.stop(id, now));
        case "start": return await change(manage.start(id));
        default: { const done = await DB.batch(manage.remove(id, now).map(run)); return done[1].results.length ? json({}) : json({}, 409); }
      }
    } catch (e) { if (e instanceof Wrong) return json({}, 400); throw e; }
  },
} satisfies ExportedHandler<Env>;
