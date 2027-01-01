// Plays songs in a webview of VS Code, whose threads cannot share memory, and measures how fast they are computed. The volume is 0.
// Needs `node engine/build.ts` and the packages of web-player/. CODE is the program, when VS Code is not in its usual place.
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { read } from "../../../web-player/scripts/songs.ts";

const PORT = 5393;
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "../../.."), out = path.join(root, "build", "webview"), files = path.join(out, "files"), player = path.join(root, "web-player");
rmSync(out, { recursive: true, force: true });
mkdirSync(files, { recursive: true });
const { build } = createRequire(path.join(player, "package.json"))("rolldown");
for (const input of [path.join(here, "page.ts"), path.join(root, "engine/host/far.worker.ts"), path.join(root, "engine/host/sink.ts")]) await build({ input, platform: "browser", external: [/^node:/], logLevel: "silent", output: { dir: files, format: "esm", codeSplitting: false, entryFileNames: "[name].js" } });
for (const name of ["engine-wasm", "relay", "soraoto-synth", "soraoto-drums"]) copyFileSync(path.join(root, "build/engine", `${name}.wasm`), path.join(files, `${name}.wasm`));
const folder = path.join(player, "public/songs"), songs = [];
for (const name of readdirSync(folder).filter((n) => n.endsWith(".soraoto"))) {
  const { plan, made } = await read(path.join(folder, name)).then((r) => ({ plan: r.plan, made: r.named }));
  songs.push({ id: name.replace(".soraoto", ""), plan, sources: made.map(({ files: _, slots: __, ...s }) => ({ ...s, module: s.module.startsWith("builtin:") ? s.module : `${/soraoto-synth|soraoto-drums/.exec(s.module)![0]}.wasm` })) });
}
writeFileSync(path.join(files, "songs.json"), JSON.stringify(songs));
copyFileSync(path.join(here, "extension.cjs"), path.join(out, "extension.cjs"));
writeFileSync(path.join(out, "package.json"), JSON.stringify({ name: "soraoto-webview-check", publisher: "local", version: "0.1.0", engines: { vscode: "^1.80.0" }, main: "./extension.cjs", activationEvents: ["onStartupFinished"] }));
const code = process.env.CODE ?? "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
// A profile of its own, so that nothing of the user's is touched. Its path must be short.
const profile = mkdtempSync(path.join(tmpdir(), "code-"));
const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const window = spawn(code, ["--new-window", "--disable-extensions", "--skip-welcome", "--disable-workspace-trust", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, `--extensionDevelopmentPath=${out}`], { env, stdio: "ignore", timeout: 180_000 }), closed = new Promise((r) => window.on("close", r));
// VS Code lets a page sound only after a click. The page has no button, so its frame is told that there was one.
const click = setInterval(async () => {
  for (const { url, webSocketDebuggerUrl } of await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => [])) if (url.startsWith("vscode-webview:")) {
    const socket = new WebSocket(webSocketDebuggerUrl);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "0", userGesture: true } }));
    socket.onmessage = () => socket.close();
    socket.onerror = () => {};
  }
}, 1000);
await closed;
clearInterval(click);
rmSync(profile, { recursive: true, force: true });
console.log(readFileSync(path.join(out, "result.json"), "utf8"));
