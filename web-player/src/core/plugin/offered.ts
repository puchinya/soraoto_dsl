// Offered plugins listed in `/plugins/marketplace.json` (spec §31.16, §51.6).
// They are downloaded only when the user chooses to install or update them.

export interface MarketplaceGitHubReleaseSource {
  source: "github-release";
  repo: string;
  tag: string;
  asset: string;
}

export type MarketplaceSource = string | MarketplaceGitHubReleaseSource;

export interface MarketplaceOwner {
  name: string;
  url?: string;
}

export interface OfferedPlugin {
  id: string;
  name: string;
  displayName: string;
  version: string;
  descriptions: Readonly<Record<string, string>>;
  category: string;
  kind: "instrument" | "effect";
  format: "soraotoplug" | "wasm";
  author: string;
  license: string;
  keywords: readonly string[];
  repository?: string;
  manual?: string;
  source: MarketplaceSource;
  size: number;
  sha256: string;
}

export interface Marketplace {
  name: string;
  owner: MarketplaceOwner;
  plugins: OfferedPlugin[];
}

const HASH = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9][\w.-]{0,149}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SEGMENT = /^[A-Za-z0-9._+-]+$/;
const LOCAL_PATH = /^\.\/[A-Za-z0-9._/-]+$/;
const MOST = 256 << 20;

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 500;

function parseSource(raw: unknown): MarketplaceSource | null {
  if (typeof raw === "string") {
    return LOCAL_PATH.test(raw) && !raw.includes("..") ? raw : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  if (
    s.source === "github-release" &&
    typeof s.repo === "string" && REPO.test(s.repo) &&
    typeof s.tag === "string" && SEGMENT.test(s.tag) &&
    typeof s.asset === "string" && SEGMENT.test(s.asset)
  ) {
    return { source: "github-release", repo: s.repo, tag: s.tag, asset: s.asset };
  }
  return null;
}

/** Validates a parsed `/plugins/marketplace.json` document and drops malformed plugin entries. */
export function parseMarketplace(raw: unknown): Marketplace | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const ownerRaw = doc.owner as Record<string, unknown> | undefined;
  if (!nonEmpty(doc.name) || !ownerRaw || typeof ownerRaw !== "object" || !nonEmpty(ownerRaw.name) || !Array.isArray(doc.plugins)) {
    return null;
  }
  const ownerUrl = typeof ownerRaw.url === "string" && ownerRaw.url.startsWith("https://") ? ownerRaw.url : undefined;
  const plugins: OfferedPlugin[] = [], seen = new Set<string>();
  for (const item of doc.plugins) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const source = parseSource(o.source);
    const id = typeof o.id === "string" ? o.id : "";
    const kind = o.kind === "instrument" || o.kind === "effect" ? o.kind : o.category === "effect" ? "effect" : "instrument";
    const descriptions: Record<string, string> = {};
    if (o.descriptions && typeof o.descriptions === "object" && !Array.isArray(o.descriptions)) {
      for (const [k, v] of Object.entries(o.descriptions as Record<string, unknown>)) if (nonEmpty(k) && nonEmpty(v)) descriptions[k] = v;
    } else if (nonEmpty(o.description)) {
      descriptions.en = o.description;
    }
    if (
      !ID.test(id) || id.includes("..") || seen.has(id) ||
      typeof o.name !== "string" || !SLUG.test(o.name) ||
      !nonEmpty(o.displayName) || !nonEmpty(o.version) || !Object.keys(descriptions).length ||
      !nonEmpty(o.category) || !nonEmpty(o.author) || !nonEmpty(o.license) ||
      (o.format !== "soraotoplug" && o.format !== "wasm") ||
      !source ||
      typeof o.size !== "number" || !Number.isInteger(o.size) || o.size <= 0 || o.size > MOST ||
      typeof o.sha256 !== "string" || !HASH.test(o.sha256)
    ) continue;
    const keywords = Array.isArray(o.keywords) ? o.keywords.filter(nonEmpty) : [];
    const repository = typeof o.repository === "string" && o.repository.startsWith("https://") ? o.repository : undefined;
    const manual = typeof o.manual === "string" && /^[a-z0-9-]+$/.test(o.manual) ? o.manual : undefined;
    seen.add(id);
    plugins.push({
      id, name: o.name, displayName: o.displayName, version: o.version, descriptions,
      category: o.category, kind, format: o.format, author: o.author, license: o.license, keywords,
      source, size: o.size, sha256: o.sha256,
      ...(repository && { repository }), ...(manual && { manual }),
    });
  }
  return { name: doc.name, owner: { name: ownerRaw.name, ...(ownerUrl && { url: ownerUrl }) }, plugins };
}

/** What `installed` of the plugins says when a song needs one of them. */
export const notInstalled = (o: OfferedPlugin) => `The plugin ${o.displayName} (${o.id}) is not installed. Download it from the Plugins tab.`;
/** Localized description of an offered plugin. */
export function offeredDescription(entry: OfferedPlugin, locale: string): string {
  const base = locale.split("-")[0];
  return entry.descriptions[locale] ?? entry.descriptions[base] ?? entry.descriptions.en ?? Object.values(entry.descriptions)[0] ?? "";
}

/** Same-origin relay path for an offered plugin package. */
export const relayPath = (sha256: string) => `plugins/marketplace/${sha256}`;

/** Downloads an offered plugin via the same-origin relay (or local relative path) with streaming progress and abort support. */
export async function fetchOffered(
  entry: Pick<OfferedPlugin, "sha256" | "size" | "format" | "source">,
  { signal, progress, fetcher = fetch, baseUrl }: { signal?: AbortSignal; progress?: (share: number) => void; fetcher?: typeof fetch; baseUrl?: string } = {},
): Promise<Blob> {
  const path = typeof entry.source === "string" ? entry.source.replace(/^\.\//, "") : relayPath(entry.sha256);
  const url = baseUrl ? new URL(path, baseUrl).href : `./${path}`;
  const response = await fetcher(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const headerLength = Number(response.headers.get("content-length") ?? 0);
  const total = headerLength > 0 ? headerLength : entry.size;
  const type = entry.format === "wasm" ? "application/wasm" : "application/zip";
  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength !== entry.size) throw new Error(`unexpected size: got ${buf.byteLength}, expected ${entry.size}`);
    progress?.(1);
    return new Blob([buf], { type });
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  progress?.(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.byteLength;
      if (loaded > entry.size) {
        await reader.cancel().catch(() => {});
        throw new Error(`file is larger than expected (${entry.size} bytes)`);
      }
      chunks.push(new Uint8Array(value));
      progress?.(Math.min(1, loaded / total));
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  if (loaded !== entry.size) throw new Error(`unexpected size: got ${loaded}, expected ${entry.size}`);
  progress?.(1);
  return new Blob(chunks, { type });
}
