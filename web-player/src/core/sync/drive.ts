// Google Drive: songs and shared modules as files in a folder of the user, sounds and settings in the place of the app.
import { type Far, type FarBody, type Item, type Kind, type Remote, RemoteError, type Trouble } from "./remote.ts";

const API = "https://www.googleapis.com/drive/v3", UPLOAD = "https://www.googleapis.com/upload/drive/v3", FOLDER = "application/vnd.google-apps.folder";
/** Only files that this app made, and its own place. */
export const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata";
const FIELDS = "id,name,mimeType,version,headRevisionId,trashed,createdTime,modifiedTime,appProperties";
interface DriveFile { id: string; name: string; mimeType: string; version: string; headRevisionId?: string; trashed?: boolean; createdTime: string; modifiedTime: string; appProperties?: Record<string, string> }
const hidden = (kind: Kind) => kind === "sound" || kind === "settings", KINDS = new Set<string>(["song", "module", "sound", "settings"]);

/** A property of a file has at most 124 bytes, so a long name takes several. */
function nameProps(name: string) { const signs = [...name], out: Record<string, string> = {}; for (let i = 0; i * 30 < signs.length; i++) out[`n${i}`] = signs.slice(i * 30, i * 30 + 30).join(""); return out; }
function nameOf(props: Record<string, string>) { let name = ""; for (let i = 0; props[`n${i}`] !== undefined; i++) name += props[`n${i}`]; return name; }
function farOf(f: DriveFile): Far | null {
  const p = f.appProperties ?? {};
  if (!KINDS.has(p.kind) || !p.id) return null;
  const time = Date.parse(f.modifiedTime) || 0;
  return { file: f.id, version: f.version, revision: f.headRevisionId ?? "", kind: p.kind as Kind, id: p.id, name: nameOf(p), shown: f.name, created: f.createdTime, made: Number(p.made) || time, changed: Number(p.changed) || time, gone: !!f.trashed };
}
async function troubleOf(response: Response): Promise<Trouble> {
  const { status } = response;
  if (status === 401) return "key";
  if (status === 429 || status >= 500) return "busy";
  if (status !== 403) return "other";
  const reason = String((await response.json().catch(() => null))?.error?.errors?.[0]?.reason ?? "");
  return /quotaExceeded/i.test(reason) && /storage/i.test(reason) ? "full" : /rateLimit|dailyLimit|quota/i.test(reason) ? "busy" : "denied";
}

export class Drive implements Remote {
  #key: () => string | null;
  #fetch: typeof fetch;
  #folder: string | null = null;
  bodies: FarBody[] = [];
  constructor(key: () => string | null, fetcher: typeof fetch = (...a) => fetch(...a)) { this.#key = key; this.#fetch = fetcher; }

  async #ask(url: string, init: RequestInit = {}, absent = false, seconds = 60) {
    const key = this.#key();
    if (!key) throw new RemoteError("key", "no key");
    let response: Response;
    try { response = await this.#fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, Authorization: `Bearer ${key}` }, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(seconds * 1000) }); }
    catch (e) { throw new RemoteError((e as Error).name === "TimeoutError" ? "busy" : "offline", `Google Drive: ${(e as Error).name}`); }
    if (absent && response.status === 404) return null;
    if (!response.ok) throw new RemoteError(await troubleOf(response), `Google Drive: HTTP ${response.status}`);
    return response;
  }
  async #json<T>(url: string, init?: RequestInit) { return await (await this.#ask(url, init))!.json() as T; }

  async account() { const { user } = await this.#json<{ user: { permissionId: string; emailAddress?: string } }>(`${API}/about?fields=user(permissionId,emailAddress)`); return { id: user.permissionId, mail: user.emailAddress ?? "" }; }
  async #all(space: "drive" | "appDataFolder") {
    const out: DriveFile[] = [];
    for (let next = ""; ;) {
      const page = await this.#json<{ files: DriveFile[]; nextPageToken?: string }>(`${API}/files?${new URLSearchParams({ spaces: space, pageSize: "1000", fields: `nextPageToken,files(${FIELDS})`, ...(next && { pageToken: next }) })}`);
      out.push(...page.files);
      if (!page.nextPageToken) return out;
      next = page.nextPageToken;
    }
  }
  async list(kinds: ReadonlySet<Kind>) {
    const [seen, own] = await Promise.all([kinds.has("song") || kinds.has("module") ? this.#all("drive") : [], kinds.size ? this.#all("appDataFolder") : []]);
    this.bodies = own.filter((f) => f.appProperties?.kind === "body" && f.appProperties.sha256).map((f) => ({ file: f.id, sha256: f.appProperties!.sha256, created: f.createdTime }));
    this.#folder = seen.filter((f) => f.mimeType === FOLDER && f.appProperties?.kind === "folder" && !f.trashed).sort((a, b) => (a.createdTime + a.id < b.createdTime + b.id ? -1 : 1))[0]?.id ?? null;
    return [...seen, ...own].map(farOf).filter((f): f is Far => !!f && kinds.has(f.kind));
  }
  async find(file: string) { const r = await this.#ask(`${API}/files/${encodeURIComponent(file)}?fields=${FIELDS}`, {}, true); return r && farOf(await r.json()); }
  async read(file: string, revision?: string) { return (await this.#ask(`${API}/files/${encodeURIComponent(file)}${revision ? `/revisions/${encodeURIComponent(revision)}` : ""}?alt=media`))!.text(); }
  async revisions(file: string) {
    const out: string[] = [];
    for (let next = ""; ;) {
      const page = await this.#json<{ revisions?: { id: string }[]; nextPageToken?: string }>(`${API}/files/${encodeURIComponent(file)}/revisions?${new URLSearchParams({ pageSize: "1000", fields: "nextPageToken,revisions(id)", ...(next && { pageToken: next }) })}`);
      out.push(...(page.revisions ?? []).map((r) => r.id));
      if (!page.nextPageToken) return out;
      next = page.nextPageToken;
    }
  }

  // The contents of files. A large one takes its time.
  async readBody(file: string) { return (await this.#ask(`${API}/files/${encodeURIComponent(file)}?alt=media`, {}, false, 1800))!.blob(); }
  async sendBody(sha256: string, body: Blob) {
    // What is larger than 5 MB needs this way: first the place for it, then the content.
    const about = { name: sha256, mimeType: "application/octet-stream", parents: ["appDataFolder"], appProperties: { kind: "body", sha256 } };
    const to = (await this.#ask(`${UPLOAD}/files?uploadType=resumable&fields=id`, { method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(about) }))!.headers.get("Location");
    // The key goes to Google only.
    if (!to?.startsWith(`${UPLOAD}/`)) throw new RemoteError("other", "Google Drive: no place for the file");
    await this.#ask(to, { method: "PUT", body }, false, 1800);
  }
  async removeBody(file: string) { await this.#ask(`${API}/files/${encodeURIComponent(file)}`, { method: "DELETE" }, true); }

  async #place() { return (this.#folder ??= (await this.#json<{ id: string }>(`${API}/files?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "soraotoDSL", mimeType: FOLDER, appProperties: { kind: "folder" } }) })).id); }
  async #send(url: string, method: string, about: object, item: Item) {
    const line = `soraoto-${crypto.randomUUID()}`, type = hidden(item.kind) ? "application/json" : "text/plain";
    const body = `--${line}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(about)}\r\n--${line}\r\nContent-Type: ${type}; charset=UTF-8\r\n\r\n${item.text}\r\n--${line}--`;
    return farOf(await this.#json<DriveFile>(url, { method, headers: { "Content-Type": `multipart/related; boundary=${line}` }, body }))!;
  }
  #props(item: Item) { return { kind: item.kind, id: item.id, made: String(item.made), changed: String(item.changed), ...nameProps(item.name) }; }
  async create(item: Item, shown: string) {
    return this.#send(`${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`, "POST", { name: shown, mimeType: hidden(item.kind) ? "application/json" : "text/plain", parents: [hidden(item.kind) ? "appDataFolder" : await this.#place()], appProperties: this.#props(item) }, item);
  }
  async update(far: Far, item: Item, shown: string) {
    // What a shorter name leaves over goes away with null.
    const old = Object.fromEntries(Object.keys(nameProps(far.name)).map((k) => [k, null]));
    const back = far.gone && !item.gone ? `&addParents=${await this.#place()}` : "";
    return this.#send(`${UPLOAD}/files/${encodeURIComponent(far.file)}?uploadType=multipart&fields=${FIELDS}${back}`, "PATCH", { name: shown, ...(!hidden(item.kind) && { trashed: item.gone }), appProperties: { ...old, ...this.#props(item) } }, item);
  }
  async remove(far: Far) {
    // The place of the app has no trash.
    if (hidden(far.kind)) await this.#ask(`${API}/files/${encodeURIComponent(far.file)}`, { method: "DELETE" }, true);
    else await this.#ask(`${API}/files/${encodeURIComponent(far.file)}?fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: '{"trashed":true}' }, true);
  }
}
