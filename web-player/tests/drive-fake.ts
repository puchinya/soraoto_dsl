// Google Drive as far as this app uses it, in memory, at the level of HTTP.
interface File { id: string; name: string; mimeType: string; parents: string[]; trashed: boolean; createdTime: string; modifiedTime: string; version: number; appProperties: Record<string, string>; revisions: { id: string; text: string }[]; body?: Blob; /** Somebody else has it. */ foreign?: boolean }
export class FakeDrive {
  files = new Map<string, File>();
  account = "person-1";
  /** Whether Google knows the user without asking. */
  signedIn = true;
  keys = new Set(["key"]);
  /** Every request, without its key. */
  asked: string[] = [];
  /** Runs before a request is answered. A test lets another device write here, or makes the network fail. */
  before: (method: string, url: URL) => void | Response | Promise<void | Response> = () => {};
  #n = 0;
  #places = new Map<string, Partial<File>>();
  /** Bytes that the user has, or no limit. */
  limit: number | undefined;
  /** How much of a content each place has. */
  parts = new Map<string, Blob>();
  /** When a content of a file came. */
  now = Date.now();

  /** A person or another program changes the file. */
  write(file: File, text: string) { file.revisions.push({ id: `r${++this.#n}`, text }); this.touch(file); }
  touch(file: File, change: Partial<File> = {}) { Object.assign(file, change); file.version = ++this.#n; file.modifiedTime = new Date().toISOString(); }
  text(file: File) { return file.revisions.at(-1)?.text ?? ""; }
  /** A person puts a file there, and lets the app read it by choosing it. */
  bring(name: string, body: Blob, more: Partial<File> = {}) { const at = new Date(this.now).toISOString(), f: File = { id: `p${++this.#n}`, name, mimeType: "application/octet-stream", parents: [], trashed: false, createdTime: at, modifiedTime: at, version: this.#n, appProperties: {}, revisions: [], body, ...more }; this.files.set(f.id, f); return f; }
  /** What lies in a folder in the trash is there, too. */
  trashed(file: File): boolean { return file.trashed || file.parents.some((p) => { const f = this.files.get(p); return !!f && this.trashed(f); }); }
  /** Where a person sees a file. */
  path(file: File): string { const p = this.files.get(file.parents[0]); return p ? `${this.path(p)}/${file.name}` : file.name; }
  of(kind: string) { return [...this.files.values()].filter((f) => f.appProperties.kind === kind); }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    init.signal?.throwIfAborted();
    const url = new URL(String(input)), method = init.method ?? "GET", headers = new Headers(init.headers);
    this.asked.push(`${method} ${url.pathname}`);
    const early = await this.before(method, url);
    if (early) return early;
    const fail = (status: number, reason: string) => Response.json({ error: { code: status, errors: [{ reason }] } }, { status });
    if (!this.keys.has(headers.get("Authorization")?.replace("Bearer ", "") ?? "")) return fail(401, "authError");
    const say = (f: File) => ({ id: f.id, name: f.name, mimeType: f.mimeType, version: String(f.version), headRevisionId: f.revisions.at(-1)?.id, trashed: this.trashed(f), parents: f.parents, ownedByMe: !f.foreign, createdTime: f.createdTime, modifiedTime: f.modifiedTime, size: String(f.body?.size ?? this.text(f)?.length ?? 0), appProperties: { ...f.appProperties } });
    const upload = url.pathname.startsWith("/upload"), path = url.pathname.replace(/^(\/upload)?\/drive\/v3\//, "").split("/");
    if (path[0] === "about") return Response.json({ storageQuota: { ...(this.limit !== undefined && { limit: String(this.limit) }), usage: String([...this.files.values()].reduce((n, f) => n + (f.body?.size ?? 0), 0)) }, user: { permissionId: this.account, emailAddress: `${this.account}@example.com` } });
    if (upload && method === "POST" && url.searchParams.get("uploadType") === "resumable") { const id = `u${++this.#n}`; this.#places.set(id, JSON.parse(String(init.body))); return new Response(null, { headers: { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` } }); }
    const place = this.#places.get(url.searchParams.get("upload_id") ?? "");
    if (place) {
      const id = url.searchParams.get("upload_id")!, [, from, size] = /^bytes (\*|\d+)(?:-\d+)?\/(\d+)$/.exec(headers.get("Content-Range") ?? "") ?? [, "0", "0"], old = this.parts.get(id) ?? new Blob([]);
      if (from !== "*" && Number(from) !== old.size) return fail(400, "badRange");
      const have = from === "*" ? old : new Blob([old, ...(init.body ? [init.body as Blob] : [])]);
      this.parts.set(id, have);
      if (have.size < Number(size)) return new Response(null, { status: 308, headers: have.size ? { Range: `bytes=0-${have.size - 1}` } : {} });
      init = { ...init, body: have };
    }
    if (place) { const at = new Date(this.now).toISOString(), f: File = { id: `f${++this.#n}`, trashed: false, createdTime: at, modifiedTime: at, version: this.#n, revisions: [], name: "", mimeType: "", parents: [], appProperties: {}, ...place, body: init.body as Blob }; this.files.set(f.id, f); return Response.json({ id: f.id }); }
    let about: Partial<File> & { appProperties?: Record<string, string | null> } = {}, text: string | undefined;
    if (upload) {
      const line = /boundary=(.*)$/.exec(headers.get("Content-Type")!)![1], parts = String(init.body).split(`--${line}`).slice(1, -1).map((p) => p.slice(p.indexOf("\r\n\r\n") + 4, -2));
      [about, text] = [JSON.parse(parts[0]), parts[1]];
    } else if (init.body) about = JSON.parse(String(init.body));
    const properties = (old: Record<string, string>) => { const out = { ...old }; for (const [k, v] of Object.entries(about.appProperties ?? {})) { if (v === null) delete out[k]; else { if (new TextEncoder().encode(k + v).length > 124) throw new Error("a property is too long"); out[k] = v; } } return out; };
    const put = (f: File) => { const { appProperties: _, ...rest } = about; const appProperties = properties(f.appProperties); this.touch(f, { ...rest as object, appProperties, parents: [...(rest.parents ?? f.parents).filter((p) => p !== url.searchParams.get("removeParents")), ...(url.searchParams.get("addParents") ? [url.searchParams.get("addParents")!] : [])] }); if (text !== undefined && text !== f.revisions.at(-1)?.text) f.revisions.push({ id: `r${++this.#n}`, text }); return Response.json(say(f)); };
    if (path[1] === "generateIds") return Response.json({ ids: Array.from({ length: Number(url.searchParams.get("count")) }, () => `g${++this.#n}`) });
    if (path[1] === undefined) {
      if (method === "POST") { const made = `f${++this.#n}`, f: File = { id: (about as { id?: string }).id ?? made, name: "", mimeType: "", parents: [], trashed: false, createdTime: new Date(1.7e12 + this.#n * 1000).toISOString(), modifiedTime: "", version: 0, appProperties: {}, revisions: [] }; this.files.set(f.id, f); return put(f); }
      const own = url.searchParams.get("spaces") === "appDataFolder", all = [...this.files.values()].filter((f) => f.parents.includes("appDataFolder") === own), from = Number(url.searchParams.get("pageToken") ?? 0), size = 2;
      return Response.json({ files: all.slice(from, from + size).map(say), ...(from + size < all.length && { nextPageToken: String(from + size) }) });
    }
    const file = this.files.get(decodeURIComponent(path[1]));
    if (!file) return fail(404, "notFound");
    if (path[2] === "revisions") {
      if (!path[3]) return Response.json({ revisions: file.revisions.map(({ id }) => ({ id })) });
      return new Response(file.revisions.find((r) => r.id === path[3])!.text);
    }
    if (method === "DELETE") { this.files.delete(file.id); return new Response(null, { status: 204 }); }
    if (method === "PATCH") return file.parents.includes("appDataFolder") && about.trashed !== undefined ? fail(403, "notSupportedForAppDataFolderFiles") : put(file);
    const range = /^bytes=(\d+)-(\d+)$/.exec(headers.get("Range") ?? "");
    if (range && file.body) return new Response(file.body.slice(Number(range[1]), Number(range[2]) + 1), { status: 206 });
    return url.searchParams.get("alt") === "media" ? new Response(file.body ?? this.text(file)) : Response.json(say(file));
  };
}
