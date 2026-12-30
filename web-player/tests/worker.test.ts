// Unit tests for the Cloudflare Worker marketplace relay (`web-player/worker/index.ts`).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseMarketplace } from "../src/core/plugin/offered.ts";
import { handleRequest, resolveMarketplaceSource } from "../worker/index.ts";

const MARKET_TEXT = readFileSync(new URL("../public/plugins/marketplace.json", import.meta.url), "utf8");
const MARKET = parseMarketplace(JSON.parse(MARKET_TEXT));
const DIFF_SINGER = MARKET?.plugins[0];

const envWith = (files: Record<string, string | Uint8Array>) => ({
  ASSETS: {
    async fetch(input: Request | URL | string) {
      const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;
      const body = files[path];
      if (body === undefined) return new Response("Not Found", { status: 404 });
      return new Response(body instanceof Uint8Array ? new Uint8Array(body) : body, { status: 200 });
    },
  },
});

test("relays exact SHA-256 entries listed in /plugins/marketplace.json with COEP-safe headers", async () => {
  assert.ok(DIFF_SINGER, "marketplace.json must contain DiffSinger");
  const expectedUrl = `https://github.com/puchinya/soraoto_dsp_diff_singer/releases/download/v${DIFF_SINGER.version}/diff-singer.soraotoplug`;
  assert.deepEqual(resolveMarketplaceSource(DIFF_SINGER.source), { kind: "url", url: expectedUrl });
  assert.deepEqual(resolveMarketplaceSource("./plugins/reverb/reverb.soraotoplug"), { kind: "asset", path: "/plugins/reverb/reverb.soraotoplug" });
  assert.equal(resolveMarketplaceSource("../secret"), null);
  assert.equal(resolveMarketplaceSource({ source: "github-release", repo: "a/b/c", tag: "v1", asset: "a.wasm" }), null);

  const fetched: string[] = [];
  const payload = new Uint8Array([1, 2, 3, 4]);
  const res = await handleRequest(
    new Request(`https://soraoto.app/plugins/marketplace/${DIFF_SINGER.sha256}`),
    envWith({ "/plugins/marketplace.json": MARKET_TEXT }),
    async (input) => {
      fetched.push(String(input));
      return new Response(payload, { status: 200, headers: { "Content-Length": String(payload.length) } });
    },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(fetched, [expectedUrl]);
  assert.equal(res.headers.get("Content-Type"), "application/zip");
  assert.equal(res.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal(res.headers.get("Content-Length"), "4");
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), payload);

  // Relative local source is served directly from ASSETS without upstream fetch.
  const localHash = "a".repeat(64);
  const localMarket = JSON.stringify({
    name: "test", owner: { name: "Owner" },
    plugins: [{ id: "net.test.local", name: "local", displayName: "Local", version: "1.0.0", description: "Local", category: "effect", format: "wasm", author: "a", license: "MIT", source: "./plugins/local.wasm", size: 3, sha256: localHash }],
  });
  const localRes = await handleRequest(
    new Request(`https://soraoto.app/plugins/marketplace/${localHash}`),
    envWith({ "/plugins/marketplace.json": localMarket, "/plugins/local.wasm": new Uint8Array([9, 8, 7]) }),
    async () => { throw new Error("must not fetch upstream for local asset"); },
  );
  assert.equal(localRes.status, 200);
  assert.equal(localRes.headers.get("Content-Type"), "application/wasm");
  assert.deepEqual(new Uint8Array(await localRes.arrayBuffer()), new Uint8Array([9, 8, 7]));

  const head = await handleRequest(
    new Request(`https://soraoto.app/plugins/marketplace/${DIFF_SINGER.sha256}`, { method: "HEAD" }),
    envWith({ "/plugins/marketplace.json": MARKET_TEXT }),
    async () => new Response(null, { status: 200, headers: { "Content-Length": "4" } }),
  );
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
});

test("rejects unlisted hashes, malformed paths, non-GET methods, and upstream failures", async () => {
  assert.ok(DIFF_SINGER);
  let called = 0;
  const neverFetch: typeof fetch = async () => { called++; return new Response("ok"); };
  const env = envWith({ "/plugins/marketplace.json": MARKET_TEXT });

  for (const path of [
    "/",
    "/plugins/marketplace/",
    "/plugins/marketplace/not-a-hash",
    `/plugins/marketplace/${"0".repeat(64)}`,
    `/plugins/marketplace/${DIFF_SINGER.sha256}/extra`,
    `/plugins/marketplace/${DIFF_SINGER.sha256.toUpperCase()}`,
  ]) {
    const res = await handleRequest(new Request(`https://soraoto.app${path}`), env, neverFetch);
    assert.equal(res.status, 404, path);
  }

  const post = await handleRequest(new Request(`https://soraoto.app/plugins/marketplace/${DIFF_SINGER.sha256}`, { method: "POST" }), env, neverFetch);
  assert.equal(post.status, 405);
  assert.equal(called, 0, "must never fetch upstream for rejected requests");

  const badGateway = await handleRequest(
    new Request(`https://soraoto.app/plugins/marketplace/${DIFF_SINGER.sha256}`),
    env,
    async () => new Response("nope", { status: 503 }),
  );
  assert.equal(badGateway.status, 502);
});
