// The broker as it is published, on this computer. TURN and the usage of it are made up.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions as convert, Miniflare } from "miniflare";
import { unstable_getMiniflareWorkerOptions as workerOptions, unstable_splitSqlQuery as split } from "wrangler";
import { decode, encode } from "../../engine/host/cbor.ts";
import { hashCode, newCode } from "../src/code.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
export const SECRETS = { TURN_KEY_ID: "key-id", TURN_KEY_SECRET: "turn-secret-value", ACCOUNT_ID: "account", USAGE_TOKEN: "usage-token-value" };
export const TURN_PASSWORD = "turn-password-value";

type Cloud = { issued: { username: string; tag: string; ttl: number }[]; revoked: string[]; usage: Map<string, number>; requests: number; queries: string[]; down: Set<"turn" | "usage" | "revoke"> };

export async function start(vars: Record<string, string> = {}, admin?: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "soraoto-link-"));
  const build = (config: string, to: string) => execFileSync("npx", ["wrangler", "deploy", "--dry-run", "--config", config, "--env", "dev", "--outdir", to], { cwd: root, stdio: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  build("wrangler.jsonc", dir);
  // The operator's screen has the same database.
  const screen = join(dir, "admin");
  if (admin) build("wrangler.admin.jsonc", screen);

  const cloud: Cloud = { issued: [], revoked: [], usage: new Map(), requests: 0, queries: [], down: new Set() };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", d => body += d).on("end", () => {
      cloud.requests++;
      const answer = (status: number, v?: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(v === undefined ? undefined : JSON.stringify(v)); };
      const bearer = req.headers.authorization;
      if (req.url === "/usage") {
        if (bearer !== `Bearer ${SECRETS.USAGE_TOKEN}`) return answer(403, {});
        if (cloud.down.has("usage")) return answer(200, { data: null, errors: [{ message: "down" }] });
        const { query } = JSON.parse(body) as { query: string }, tag = /customIdentifier: "(\w+)"/.exec(query)?.[1], hourly = query.includes("datetimeHour");
        cloud.queries.push(query);
        const egressBytes = cloud.usage.get(tag ?? "total"), to = /date_leq: "([\d-]+)"/.exec(query)![1];
        return answer(200, { data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: egressBytes === undefined ? [] : [{ sum: { egressBytes }, ...(hourly ? { dimensions: { datetimeHour: `${to}T00:00:00Z` } } : {}) }] }] } }, errors: null });
      }
      if (bearer !== `Bearer ${SECRETS.TURN_KEY_SECRET}`) return answer(403, {});
      const revoke = /^\/turn\/key-id\/credentials\/([^/]+)\/revoke$/.exec(req.url!);
      if (revoke) { if (cloud.down.has("revoke")) return answer(500); cloud.revoked.push(decodeURIComponent(revoke[1])); return answer(204); }
      if (req.url !== "/turn/key-id/credentials/generate-ice-servers" || cloud.down.has("turn")) return answer(500, {});
      const { ttl, customIdentifier } = JSON.parse(body), username = `user/${randomBytes(6).toString("hex")}`;
      cloud.issued.push({ username, tag: customIdentifier, ttl });
      answer(201, { iceServers: [{ urls: ["stun:stun.example:3478"] }, { urls: ["turn:turn.example:3478?transport=udp"], username, credential: TURN_PASSWORD }] });
    });
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const cloudUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const { workerOptions: o } = workerOptions(join(root, "wrangler.jsonc"), "dev");
  const { workerOptions: a } = workerOptions(join(root, "wrangler.admin.jsonc"), "dev");
  const said: string[] = [];
  const mf = new Miniflare(convert({
    workers: [{ ...o, modules: [{ type: "ESModule", path: join(dir, "index.js") }], modulesRoot: dir, routes: undefined, name: "link",
    bindings: { ...(o.bindings as object), ...SECRETS, PERIOD_DAY: "1", TURN_API: `${cloudUrl}/turn`, USAGE_API: `${cloudUrl}/usage`, ...vars } },
    ...(admin ? [{ ...a, modules: [{ type: "ESModule", path: join(screen, "index.js") }, ...readdirSync(screen).filter(f => /\.(html|css|client\.js)$/.test(f)).map(f => ({ type: "Text", path: join(screen, f) }))], modulesRoot: screen, routes: undefined, name: "admin", bindings: { ...(a.bindings as object), PERIOD_DAY: "1", ...admin } }] : [])],
    handleRuntimeStdio: (out: NodeJS.ReadableStream, err: NodeJS.ReadableStream) => { for (const s of [out, err]) s.on("data", d => said.push(String(d))); },
  } as unknown as Parameters<typeof convert>[0]));
  const url = (await mf.ready).href.replace("http", "ws"), db = await mf.getD1Database("DB");
  for (const f of readdirSync(join(root, "migrations")).sort()) for (const s of split(readFileSync(join(root, "migrations", f), "utf8"))) await db.prepare(s).run();
  const worker = await mf.getWorker("link");

  let ip = 0;
  return {
    cloud, db, said, url,
    /** Asks the operator's screen. Miniflare itself refuses an `Origin` that is not of this computer. */
    screen: async (path: string, set: RequestInit = {}) => (await mf.getWorker("admin")).fetch(`http://localhost${path}`, set as object) as unknown as Promise<Response>,
    /** One run of what happens every minute. */
    tend: (at: number) => worker.scheduled({ scheduledTime: new Date(at), cron: "* * * * *" }),
    sleep: (room: string) => mf.unsafeEvictDurableObject("link", "Room", { name: room, webSockets: "hibernate" }),
    line: (path: string, from = `10.0.${ip >> 8}.${ip++ & 255}`) => Line.open(`${url}v1/rooms/${path}`, from),
    /** A device that has been heard. The local runtime ends the line of one that was not only much later. */
    async device(room: string) { const l = await this.line(room); l.ws.send("ping"); await l.raw(); return l; },
    async code(set: Record<string, string | number | null> = {}) {
      const code = newCode(), tag = `c${randomBytes(8).toString("hex")}`;
      const row = { hash: await hashCode(code), tag, name: "a name nobody may see", created: Date.now(), expires: Date.now() + 60_000, cap: 10e9, ...set };
      const r = await db.prepare(`INSERT INTO codes (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")}) RETURNING id`).bind(...Object.values(row)).first<{ id: number }>();
      return { code, tag, id: r!.id };
    },
    async stop() { await mf.dispose(); server.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
export type Broker = Awaited<ReturnType<typeof start>>;

export function newRoom(secret: Uint8Array = randomBytes(32)) {
  return { secret, id: createHash("sha256").update("soraoto link room").update(secret).digest("base64url") };
}

/** One WebSocket. Every message is kept until it is asked for. */
export class Line {
  ws: WebSocket; got: (Uint8Array | string)[] = []; closed: number | null = null;
  #wake: (() => void)[] = [];
  constructor(ws: WebSocket) {
    this.ws = ws; ws.binaryType = "arraybuffer";
    ws.onmessage = e => { this.got.push(typeof e.data === "string" ? e.data : new Uint8Array(e.data)); this.#go(); };
    ws.onclose = e => { this.closed = e.code; this.#go(); };
  }
  #go() { for (const f of this.#wake.splice(0)) f(); }
  static async open(url: string, from: string) {
    const ws = new WebSocket(url, { headers: { "cf-connecting-ip": from } } as unknown as string[]), l = new Line(ws);
    await new Promise<void>((yes, no) => { ws.onopen = () => yes(); ws.onerror = () => no(new Error(`no line: ${url}`)); });
    ws.onerror = null;
    return l;
  }
  async until<T>(have: () => T | undefined | null, what: string, ms = 5000): Promise<T> {
    for (const end = Date.now() + ms; ;) {
      const v = have();
      if (v !== undefined && v !== null) return v;
      const left = end - Date.now();
      if (left <= 0) throw new Error(`nothing came: ${what} (closed: ${this.closed})`);
      await new Promise<void>(r => { const t = setTimeout(r, left); this.#wake.push(() => { clearTimeout(t); r(); }); });
    }
  }
  raw() { return this.until(() => this.got.shift(), "a message"); }
  async next(): Promise<any> { return decode(await this.raw() as Uint8Array); }
  end(ms?: number) { return this.until(() => this.closed, "the end", ms); }
  send(v: unknown) { this.ws.send(encode(v)); }
  async ask(v: unknown) { this.send(v); return this.next(); }
}

export async function own(b: Broker, room = newRoom(), from?: string) {
  const line = await b.line(`${room.id}/owner`, from);
  return { ...room, line, ready: (await line.ask({ own: room.secret })).ready as { relay: string | null; usage: { used: number; cap: number; until: number; checked: number | null } | null } };
}
