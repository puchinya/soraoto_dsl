// The plugins that come from another repository as released files. To take a new release: change its version and both sums.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { descriptorOf } from "./host/descriptor.ts";
import type { Descriptor } from "./host/types.ts";
import { filesOf, openPackage } from "./ui/archive.ts";

interface Pinned { url: string; sha256: string }
/** By the name in a song. The descriptor in a package has the names of the presets, but not their values, so the release has these in a file of their own. */
const RELEASED: Record<string, { module: string; plugin: Pinned; presets: Pinned }> = {
  SoraotoSynth: {
    module: "soraoto-synth",
    plugin: { url: "https://github.com/puchinya/soraoto_dsp_soraoto_synth/releases/download/0.1.1/soraoto-synth.soraotoplug", sha256: "93070811c53317d97cdf155de5fdcb32cf625d3933e3d43b2e88209b907edb50" },
    presets: { url: "https://github.com/puchinya/soraoto_dsp_soraoto_synth/releases/download/0.1.1/soraoto-synth.presets.json", sha256: "08d25ffdeefa8f26c0ab3bd43dbe4133cea6f44d9a1bbd1d9534d10218e8a4f3" },
  },
  SoraotoDrums: {
    module: "soraoto-drums",
    plugin: { url: "https://github.com/puchinya/soraoto_dsp_soraoto_drums/releases/download/0.1.1/soraoto-drums.soraotoplug", sha256: "d328f762582888538f29488c19472938d43f7ddf4ad3b206e1ea2fa5e85f2ec4" },
    presets: { url: "https://github.com/puchinya/soraoto_dsp_soraoto_drums/releases/download/0.1.1/soraoto-drums.presets.json", sha256: "97018edf7722d61f25811078c89f577483257980017eec3b3396fa62e3f13264" },
  },
};

/** Each file is downloaded once, and named by its sum. */
const KEPT = new URL("../build/released/", import.meta.url);
const sumOf = (body: Uint8Array) => createHash("sha256").update(body).digest("hex");

/** The file with exactly this content. Another one is never used. `kept` is the folder for what was downloaded. */
export async function pinned({ url, sha256 }: Pinned, kept = KEPT): Promise<Uint8Array<ArrayBuffer>> {
  const file = new URL(sha256, kept);
  try { const body = new Uint8Array(readFileSync(file)); if (sumOf(body) === sha256) return body; } catch { /* not there yet */ }
  const wrong = (why: unknown): never => { throw new Error(`${url} cannot be used: ${why}`); };
  const answer = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(wrong);
  if (!answer.ok) wrong(`the server answered ${answer.status}`);
  const body = new Uint8Array(await answer.arrayBuffer().catch(wrong)), sum = sumOf(body);
  if (sum !== sha256) wrong(`its SHA-256 is ${sum}, not ${sha256}`);
  // Several programs may get it at once, so nobody sees a part of it.
  const part = new URL(`${sha256}.${process.pid}`, kept);
  mkdirSync(kept, { recursive: true }); writeFileSync(part, body); renameSync(part, file);
  return body;
}

export interface Released { module: string; body: Uint8Array<ArrayBuffer>; code: Uint8Array<ArrayBuffer>; descriptor: Descriptor; files: Map<string, Uint8Array<ArrayBuffer>>; presets: Record<string, Record<string, number | string | boolean>> }
/** All of them, opened. */
export async function released(): Promise<Record<string, Released>> {
  return Object.fromEntries(await Promise.all(Object.entries(RELEASED).map(async ([name, { module, plugin, presets }]) => {
    const [body, values] = await Promise.all([pinned(plugin), pinned(presets)]), { code: blob } = await openPackage(new Blob([body])), code = new Uint8Array(await blob.arrayBuffer());
    const made = await WebAssembly.compile(code), descriptor = descriptorOf(made), all = JSON.parse(new TextDecoder().decode(values));
    if (descriptor.factory_presets.map((p) => p.meta.name).sort().join() !== Object.keys(all).sort().join()) throw new Error(`the presets of ${name} are those of another release`);
    return [name, { module, body, code, descriptor, files: await filesOf(made), presets: Object.fromEntries(Object.keys(all).sort().map((n) => [n, all[n].values])) }] as const;
  })));
}
