// Relays plugin packages listed in /plugins/marketplace.json by exact SHA-256.
// Static assets in ./dist are served directly by Cloudflare Assets without invoking this worker.

export interface AssetsBinding {
  fetch(input: Request | URL | string): Promise<Response>;
}

export interface Env {
  ASSETS: AssetsBinding;
}

interface GitHubReleaseSource {
  source: "github-release";
  repo: string;
  tag: string;
  asset: string;
}

interface MarketplacePluginRaw {
  sha256?: unknown;
  source?: unknown;
  format?: unknown;
  size?: unknown;
}

const RELAY_PATH = /^\/plugins\/marketplace\/([0-9a-f]{64})$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SEGMENT = /^[A-Za-z0-9._+-]+$/;
const LOCAL_PATH = /^\.\/[A-Za-z0-9._/-]+$/;

/** Resolves a validated marketplace `source` field to either a local asset path or an upstream GitHub Release URL. */
export function resolveMarketplaceSource(source: unknown): { kind: "asset"; path: string } | { kind: "url"; url: string } | null {
  if (typeof source === "string") {
    if (!LOCAL_PATH.test(source) || source.includes("..")) return null;
    return { kind: "asset", path: `/${source.slice(2)}` };
  }
  if (!source || typeof source !== "object") return null;
  const s = source as Partial<GitHubReleaseSource>;
  if (
    s.source === "github-release" &&
    typeof s.repo === "string" && REPO.test(s.repo) &&
    typeof s.tag === "string" && SEGMENT.test(s.tag) &&
    typeof s.asset === "string" && SEGMENT.test(s.asset)
  ) {
    return { kind: "url", url: `https://github.com/${s.repo}/releases/download/${s.tag}/${s.asset}` };
  }
  return null;
}

/** Relays only files listed in /plugins/marketplace.json by their exact SHA-256 hash. */
export async function handleRequest(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const match = RELAY_PATH.exec(url.pathname);
  if (!match) return new Response("Not Found", { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const listResponse = await env.ASSETS.fetch(new Request(new URL("/plugins/marketplace.json", url)));
  if (!listResponse.ok) return new Response("Not Found", { status: 404 });

  let doc: unknown;
  try {
    doc = await listResponse.json();
  } catch {
    return new Response("Internal Server Error", { status: 500 });
  }
  const plugins = doc && typeof doc === "object" && Array.isArray((doc as { plugins?: unknown }).plugins)
    ? (doc as { plugins: MarketplacePluginRaw[] }).plugins
    : null;
  if (!plugins) return new Response("Not Found", { status: 404 });

  const sha256 = match[1];
  const entry = plugins.find((item) => item && typeof item === "object" && item.sha256 === sha256);
  const target = entry ? resolveMarketplaceSource(entry.source) : null;
  if (!entry || !target) return new Response("Not Found", { status: 404 });

  let upstream: Response;
  try {
    upstream = target.kind === "asset"
      ? await env.ASSETS.fetch(new Request(new URL(target.path, url), { method: request.method }))
      : await fetcher(target.url, {
          method: request.method,
          redirect: "follow",
          headers: { "User-Agent": "soraoto-web-player" },
        });
  } catch {
    return new Response("Bad Gateway", { status: 502 });
  }
  if (!upstream.ok) return new Response("Bad Gateway", { status: 502 });

  const headers = new Headers({
    "Content-Type": entry.format === "wasm" ? "application/wasm" : "application/zip",
    "Cache-Control": "public, max-age=31536000, immutable",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  const length = upstream.headers.get("content-length") ?? (typeof entry.size === "number" && entry.size > 0 ? String(entry.size) : null);
  if (length) headers.set("Content-Length", length);

  return new Response(request.method === "HEAD" ? null : upstream.body, { status: 200, headers });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
