// A released file is used only when it has the content that was pinned, and is downloaded once.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pinned } from "./released.ts";

const folder = mkdtempSync(path.join(tmpdir(), "soraoto-released-")), kept = pathToFileURL(`${folder}/`), sum = (text: string) => createHash("sha256").update(text).digest("hex");
let asked = 0;
const server = createServer((q, a) => { asked++; if (q.url === "/good") a.end("good"); else { a.statusCode = 404; a.end("none"); } });
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address() as AddressInfo, at = (name: string) => `http://127.0.0.1:${port}/${name}`, text = async (url: string, sha256: string) => new TextDecoder().decode(await pinned({ url, sha256 }, kept));
try {
  await assert.rejects(text(at("good"), sum("another")), /its SHA-256 is/);
  await assert.rejects(text(at("absent"), sum("good")), /answered 404/);
  assert.equal(await text(at("good"), sum("good")), "good"); assert.equal(asked, 3);
  assert.equal(await text(at("good"), sum("good")), "good"); assert.equal(asked, 3, "it was downloaded again");
  // What was changed on the disk is not used either.
  writeFileSync(new URL(sum("good"), kept), "bad");
  assert.equal(await text(at("good"), sum("good")), "good"); assert.equal(asked, 4);
  await new Promise((done) => server.close(done));
  assert.equal(await text(at("good"), sum("good")), "good", "without a network");
  await assert.rejects(text(at("good"), sum("later")), /cannot be used/);
  console.log("PASS released files");
} finally { server.close(); rmSync(folder, { recursive: true }); }
