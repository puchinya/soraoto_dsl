// Tells the operator's screen which application of Cloudflare Access it is behind. Until then it lets nobody in.
//   npm run access -- <dev|production>
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const place = process.argv[2], cwd = fileURLToPath(new URL("..", import.meta.url));
function stop(why: string): never { console.error(`\n${why} 何も登録していない。`); process.exit(1); }
if (place !== "dev" && place !== "production") stop("devかproductionを書く。");
const address = place === "dev" ? "linkdev-admin.soraoto.app" : "link-admin.soraoto.app";
console.log(`${address}の、Cloudflare Accessの設定を登録する。\n`);

const lines = createInterface({ input: process.stdin, output: process.stdout });
const team = (await lines.question("チームのドメイン(例: example.cloudflareaccess.com): ")).trim().replace(/^https:\/\//, "").replace(/\/$/, "");
const ACCESS_AUD = (await lines.question("アプリケーションのAUDタグ: ")).trim();
lines.close();
if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) stop("チームのドメインの形が違う。");
if (!/^[0-9a-f]{64}$/.test(ACCESS_AUD)) stop("AUDタグの形が違う。");
const ACCESS_TEAM = `https://${team}`, r = await fetch(`${ACCESS_TEAM}/cdn-cgi/access/certs`).catch(() => null);
if (!r?.ok || !((await r.json()) as { keys?: unknown[] }).keys?.length) stop("そのチームの鍵を読めない。");

const { status } = spawnSync("npx", ["wrangler", "secret", "bulk", "--config", "wrangler.admin.jsonc", "--env", place], { cwd, input: JSON.stringify({ ACCESS_TEAM, ACCESS_AUD }), stdio: ["pipe", "inherit", "inherit"] });
if (status) stop("Cloudflareに登録できなかった。");
console.log("登録した。");
