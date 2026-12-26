// Keeps the files of the app, so that it opens without a network. The build adds the list of the files.
interface Extendable extends Event { waitUntil(done: Promise<unknown>): void }
interface Fetching extends Extendable { request: Request; respondWith(response: Promise<Response>): void }
interface Worker { addEventListener(type: "install" | "activate", listen: (event: Extendable) => void): void; addEventListener(type: "fetch", listen: (event: Fetching) => void): void }

const worker = self as unknown as Worker, PREFIX = "soraoto-app-", KEPT = PREFIX + __APP_VERSION__;
const urls = new Set(__APP_FILES__.map((file) => new URL(file, location.href).href));
/** The name of these files, or the version in their address, changes with the contents. */
const fixed = (url: URL) => url.pathname.includes("/assets/") || url.searchParams.has("v");
const kept = async (url: string) => (await caches.open(KEPT)).match(url);

worker.addEventListener("install", (event) => event.waitUntil((async () => {
  const cache = await caches.open(KEPT);
  await cache.addAll([...urls].map((url) => new Request(url, { cache: "no-cache" })));
})()));

// The browser waits with this until every page of the earlier version is closed, so no page loses its files.
worker.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== KEPT) await caches.delete(name);
})()));

worker.addEventListener("fetch", (event) => {
  const { request } = event, url = new URL(request.url);
  url.hash = "";
  // Leaves everything else to the browser: other sites, and the window that signs in to Google.
  if (request.method !== "GET" || !urls.has(url.href)) return;
  event.respondWith((async () => {
    if (fixed(url)) return await kept(url.href) ?? fetch(request);
    try { return await fetch(request); }
    catch (error) { const response = await kept(url.href); if (response) return response; throw error; }
  })());
});
