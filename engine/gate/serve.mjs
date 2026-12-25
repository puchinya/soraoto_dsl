// Serves the gate page with the headers shared memory needs.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
const files = { "/": ["web/index.html", "text/html"], "/gate-core.mjs": ["web/gate-core.mjs", "text/javascript"], "/worker.mjs": ["web/worker.mjs", "text/javascript"], "/sink.mjs": ["web/sink.mjs", "text/javascript"] };
for (const n of ["host", "plugin", "relay"]) files[`/wasm/${n}.wasm`] = [`../../build/engine-gate/${n}.wasm`, "application/wasm"];
const port = Number(process.env.PORT ?? 5190);
createServer(async (req, res) => {
  const f = files[new URL(req.url, "http://x").pathname];
  if (!f) return res.writeHead(404).end();
  try {
    const body = await readFile(new URL(f[0], import.meta.url));
    res.writeHead(200, { "Content-Type": f[1], "Cache-Control": "no-store", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" }).end(body);
  } catch { res.writeHead(500).end("Run node gate/build.mjs first"); }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/`));
