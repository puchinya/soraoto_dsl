// Asks for the secrets of one place, tries them, and hands them to Cloudflare.
//   npm run secrets -- <dev|production>
// They are not shown, and not written to this computer.
import { execFileSync, spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";
import { ask, dates } from "../src/ask.ts";
import { day } from "../src/period.ts";

const place = process.argv[2], cwd = fileURLToPath(new URL("..", import.meta.url));
function stop(why: string): never { console.error(`\n${why} 何も登録していない。`); process.exit(1); }
if (place !== "dev" && place !== "production") stop("devかproductionを書く。");
if (!process.stdin.isTTY) stop("端末で動かす。");
const echo = (on: boolean) => execFileSync("stty", [on ? "echo" : "-echo"], { stdio: "inherit" });
process.on("exit", () => echo(true));

async function read(what: string, form: RegExp, hidden: boolean) {
  const lines = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  const v = (await lines.question(`${what}${hidden ? "(貼っても表示されない)" : ""}: `)).trim();
  lines.close(); if (hidden) console.log();
  return form.test(v) ? v : stop(`${what}の形が違う。`);
}

const vars = readConfig({ config: `${cwd}wrangler.jsonc`, env: place }).vars as { TURN_API: string; USAGE_API: string };
console.log(`${place === "dev" ? "開発用" : "本番用"}の仲介サーバーに登録する。\n`);
const id = /^[0-9a-f]{32}$/;
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID ?? await read("CloudflareのアカウントID", id, false);
if (!id.test(ACCOUNT_ID)) stop("CloudflareのアカウントIDの形が違う。");
const TURN_KEY_ID = await read("TURNのキーのID(Token ID)", id, false);
// Off for both, so that nothing shows between the questions.
echo(false);
const TURN_KEY_SECRET = await read("TURNのキーのAPIトークン", /^[\x21-\x7e]{40,}$/, true);
const USAGE_TOKEN = await read("使用量を読むトークン(Account Analyticsの読み取り)", /^[\x21-\x7e]{30,}$/, true);
echo(true);

const turn = await fetch(`${vars.TURN_API}/${TURN_KEY_ID}/credentials/generate-ice-servers`, { method: "POST", headers: { authorization: `Bearer ${TURN_KEY_SECRET}`, "content-type": "application/json" }, body: JSON.stringify({ ttl: 60, customIdentifier: "try" }) }).catch(() => null);
await turn?.body?.cancel();
if (!turn?.ok) stop(`TURNのキーが使えない(${turn?.status ?? "つながらない"})。`);
console.log("TURNのキー: 使える");
const now = Date.now();
try { await ask({ USAGE_API: vars.USAGE_API, USAGE_TOKEN, ACCOUNT_ID }, dates(day(now - 86_400_000), day(now)), true); }
catch (e) { stop(`使用量を読めない(${(e as Error).message})。`); }
console.log("使用量のトークン: 使える\n");

const { status } = spawnSync("npx", ["wrangler", "secret", "bulk", "--env", place], { cwd, input: JSON.stringify({ ACCOUNT_ID, TURN_KEY_ID, TURN_KEY_SECRET, USAGE_TOKEN }), stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID } });
if (status) stop("Cloudflareに登録できなかった。");
console.log("登録した。");
