// Serves the gate page with the headers shared memory needs.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { browserModule } from "../strip.ts";

const files: Record<string, [string, string]> = { "/": ["web/index.html", "text/html"] };
for (const n of ["gate-core", "worker", "sink"]) files[`/${n}.js`] = [`web/${n}.ts`, "text/javascript"];
for (const n of ["host", "plugin", "relay"]) files[`/wasm/${n}.wasm`] = [`../../build/engine-gate/${n}.wasm`, "application/wasm"];
const port = Number(process.env.PORT ?? 5190);
createServer(async (req, res) => {
  const f = files[new URL(req.url, "http://x").pathname];
  if (!f) return res.writeHead(404).end();
  try {
    const file = new URL(f[0], import.meta.url), body = f[0].endsWith(".ts") ? await browserModule(file) : await readFile(file);
    res.writeHead(200, { "Content-Type": f[1], "Cache-Control": "no-store", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" }).end(body);
  } catch { res.writeHead(500).end("Run node gate/build.ts first"); }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/`));
