// @ts-check
// The operator's screen. What people typed is only ever put in as text.

/** @typedef {{ id: number, name: string, memo: string, fields: [string, string][], state: "used" | "unused" | "stopped" | "expired" | "revoked" | "deleted", created: number, expires: number, used: number | null, issued: number | null, checked: number | null, cap: number, today: number, month: number }} Code */
/** @typedef {{ place: string, now: number, all: { stopped: number | null, checked: number | null, used: number, cap: number }, codes: Code[] }} Known */
/** @typedef {{ days: { day: string, bytes: number }[], periods: string[] }} Usage */

const GB = 1e9, FREE = 1000 * GB, DAY = 86_400_000;
const NOTE = "上限に達しても、使用中の中継は最長で約1時間続き、その分は上限を超えて使われることがあります。すぐに止めたいときは「停止」を使います。";
const STATES = { used: "使用中", unused: "未使用", stopped: "停止中", expired: "期限切れ", revoked: "取り消し済み", deleted: "削除済み" };

/** @param {string} id @returns {any} */
const $ = (id) => document.getElementById(id);
/** @param {string} tag @param {Record<string, any>} [set] @param {...(Node | string | null | false)} inside @returns {any} */
function h(tag, set = {}, ...inside) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(set)) if (k in e) /** @type {any} */ (e)[k] = v; else e.setAttribute(k, String(v));
  put(e, ...inside);
  return e;
}
/** Shows this in it, and nothing else. What is `false` or `null` is left out. @param {Element} e @param {...(Node | string | null | false)} inside */
function put(e, ...inside) { e.replaceChildren(.../** @type {(Node | string)[]} */ (inside.filter((x) => x !== null && x !== false))); }
/** @param {number} b */
const amount = (b) => b > 0 && b < GB / 100 ? "0.01 GB未満" : `${(b / GB).toLocaleString("ja", { maximumFractionDigits: 2 })} GB`;
/** @param {number | null} t */
const time = (t) => t === null ? "まだない" : new Date(t).toLocaleString("ja", { dateStyle: "medium", timeStyle: "short" });
/** @param {number} part @param {number} whole */
const share = (part, whole) => whole ? `${(part / whole * 100).toLocaleString("ja", { maximumFractionDigits: 1 })}%` : "-";

/** @type {Known | null} */ let known = null;
/** @type {number | null} */ let chosen = null;
/** @type {Usage | null} */ let usage = null;
let monthly = false;

class Failed extends Error {}
/** @param {string} path @param {object} [body] */
async function ask(path, body) {
  let r;
  // Access answers with its own page when the sign-in has ended.
  try { r = await fetch(path, { redirect: "manual", ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }); }
  catch { throw new Failed("つながりません。通信を確かめてください。"); }
  if (r.type === "opaqueredirect" || r.status === 403 || r.status === 401) throw new Failed("サインインの期限が切れました。このページを開き直してください。");
  if (r.status === 400) throw new Failed("入力を確かめてください。");
  if (r.status === 409) throw new Failed("できませんでした。コードの状態が変わっています。");
  if (!r.ok) throw new Failed("できませんでした。しばらくしてからやり直してください。");
  return r.json();
}
/** @param {string} words @param {boolean} [bad] */
function say(words, bad = false) { $("said").textContent = words; $("said").className = bad ? "bad" : ""; }
/** @param {unknown} e */
const why = (e) => { if (e instanceof Failed) return e.message; console.error(e); return "できませんでした。"; };

async function load() {
  known = await ask("/api/codes");
  if (chosen !== null && known?.codes.every((c) => c.id !== chosen)) chosen = null;
  usage = chosen === null ? null : await ask(`/api/codes/${chosen}/usage`);
  draw();
}
/** Does one thing, and shows what came of it. @param {() => Promise<unknown>} work @param {string} done */
async function act(work, done) {
  say("");
  /** @type {unknown} */ let wrong = null;
  try { await work(); } catch (e) { wrong = e; }
  try { await load(); } catch (e) { wrong ??= e; }
  if (wrong) say(why(wrong), true); else say(done);
}

/** A window that asks for something. `work` runs when it is confirmed. A failure stays in it.
 * @param {string} title @param {(Node | string)[]} inside @param {string} yes @param {() => Promise<unknown>} work @param {{ bad?: boolean, done?: string }} [set] */
function open(title, inside, yes, work, { bad = false, done = "" } = {}) {
  const wrong = h("p", { className: "bad", role: "alert" }), go = h("button", { className: bad ? "bad" : "main" }, yes);
  const box = h("dialog", { ariaLabel: title }, h("form", { method: "dialog", onsubmit: async (/** @type {Event} */ e) => {
    e.preventDefault(); wrong.textContent = "";
    if (go.disabled) return;
    go.disabled = true;
    try { await work(); box.close(); await act(async () => {}, done); } catch (x) { wrong.textContent = why(x); } finally { go.disabled = false; }
  } }, h("h2", {}, title), ...inside, wrong, h("div", { className: "row" }, go, h("button", { type: "button", onclick: () => box.close() }, "キャンセル"))));
  box.addEventListener("close", () => box.remove());
  document.body.append(box); box.showModal();
}

/** The fields for what a code is known by. @param {Code} [c] */
function naming(c) {
  const name = h("input", { required: true, maxLength: 100, value: c?.name ?? "", placeholder: "例: 自宅のMac" }), memo = h("textarea", { maxLength: 2000, rows: 2, value: c?.memo ?? "" }), pairs = h("div", { className: "pairs" });
  const add = (k = "", v = "") => { const row = h("div", { className: "pair" }, h("input", { maxLength: 50, value: k, placeholder: "項目名", ariaLabel: "項目名" }), h("input", { maxLength: 500, value: v, placeholder: "値", ariaLabel: "値" }), h("button", { type: "button", onclick: () => row.remove() }, "消す")); pairs.append(row); return row; };
  for (const [k, v] of c?.fields ?? []) add(k, v);
  return {
    inside: [h("label", {}, "名前(必須)", name), h("label", {}, "メモ", memo), h("div", {}, "項目(例: 利用者、用途、連絡先)", pairs, h("button", { type: "button", onclick: () => add().querySelector("input").focus() }, "項目を足す"))],
    read() {
      const fields = [...pairs.children].map((r) => [...r.querySelectorAll("input")].map((i) => i.value.trim())).filter(([k, v]) => k || v);
      if (fields.some(([k]) => !k)) throw new Failed("項目名を入れてください。");
      if (new Set(fields.map(([k]) => k)).size !== fields.length) throw new Failed("同じ項目名は1つだけ使えます。");
      return { name: name.value, memo: memo.value, fields };
    },
  };
}
/** @param {number} value */
const capInput = (value) => h("input", { type: "number", min: "0", max: "800", step: "any", required: true, value: String(value / GB), inputMode: "decimal" });

function issue() {
  const n = naming(), cap = capInput(10 * GB);
  open("コードを発行", [...n.inside, h("label", {}, "1か月の上限(GB)", cap), h("p", { className: "note" }, NOTE)], "発行する", async () => {
    const made = await ask("/api/codes", { ...n.read(), cap: Number(cap.value) * GB });
    chosen = made.id; show(made.code, made.expires);
  }, { done: "発行しました。" });
}
/** Whether the text of `e` was copied. If not, it stays selected. @param {HTMLElement} e */
async function copy(e) {
  getSelection()?.selectAllChildren(e);
  // Works in the browsers inside of other programs, which refuse the other way.
  if (document.execCommand("copy")) return true;
  return navigator.clipboard.writeText(e.textContent ?? "").then(() => true, () => false);
}
/** The only time that a code is seen. @param {string} code @param {number} expires */
function show(code, expires) {
  const told = h("p", { role: "status" }), text = h("p", { className: "code" }, code);
  const box = h("dialog", { ariaLabel: "登録コード" }, h("form", { method: "dialog" }, h("h2", {}, "登録コード"), text,
    h("p", {}, "このコードは、いまだけ見られます。閉じる前に控えてください。"), h("p", { className: "note" }, `${time(expires)}までに、音源サーバーの「スマホとつなぐ」に入れます。使えるPCは1台です。`), told,
    h("div", { className: "row" }, h("button", { type: "button", className: "main", onclick: async () => { told.textContent = await copy(text) ? "コピーしました。" : "コピーできませんでした。コードを選んであるので、キーボードかメニューでコピーしてください。"; } }, "コピー"), h("button", {}, "控えたので閉じる"))));
  box.addEventListener("cancel", (/** @type {Event} */ e) => e.preventDefault());
  box.addEventListener("close", () => box.remove());
  document.body.append(box); box.showModal();
}

function draw() {
  if (!known) return;
  const { all, place, now } = known;
  $("place").textContent = place === "production" ? "本番用" : "開発用";
  const old = (all.checked ?? 0) < now - 30 * 60_000;
  put($("all"),
    h("div", { className: "row" }, h("h2", {}, "全体の使用量"), h("button", { className: all.stopped ? "main" : "bad", onclick: () => all.stopped
      ? open("中継をすべて再開", [h("p", {}, "すべての音源サーバーで、中継を使えるようにします。個別に停止したものは、停止のままです。")], "再開する", () => ask("/api/all", { stopped: false }), { done: "中継を再開しました。" })
      : open("中継をすべて止める", [h("p", {}, "すべての音源サーバーの中継を止めます。使用中の中継も、数分のうちに切れます。直接の接続は、そのまま使えます。")], "すべて止める", () => ask("/api/all", { stopped: true }), { bad: true, done: "中継をすべて止めました。" }) }, all.stopped ? "中継を再開" : "中継をすべて止める")),
    h("p", { className: "big" }, `${amount(all.used)} `, h("small", { className: "quiet" }, `/ ${amount(all.cap)}(${share(all.used, all.cap)})・無料枠の${share(all.used, FREE)}`)),
    h("meter", { max: all.cap, value: all.used, ariaLabel: "全体の上限に占める割合" }),
    h("p", { className: "note" }, `今月の推計。最後に調べた時刻: ${time(all.checked)}`),
    all.stopped !== null && h("p", { className: "bad" }, `${time(all.stopped)}から、中継をすべて止めています。`),
    old && h("p", { className: "bad" }, "使用量を30分以上調べられていないため、新しい中継を許可していません。"),
  );
  list(); one();
}

function list() {
  if (!known) return;
  const words = $("find").value.trim().toLowerCase().split(/\s+/), only = $("only").value, order = $("order").value;
  const ended = (/** @type {Code} */ c) => c.state === "expired" || c.state === "revoked" || c.state === "deleted";
  const codes = known.codes.filter((c) => {
    const said = [c.name, c.memo, ...c.fields.flat()].join("\n").toLowerCase();
    return (only === "ended" ? ended(c) : only ? c.state === only : !ended(c)) && words.every((/** @type {string} */ w) => said.includes(w));
  }).sort((a, b) => order === "name" ? a.name.localeCompare(b.name, "ja") : order === "new" ? b.id - a.id : b[/** @type {"month"} */ (order)] - a[/** @type {"month"} */ (order)] || b.id - a.id);
  $("list").replaceChildren(...codes.map((c) => h("li", {}, h("button", { "aria-current": c.id === chosen, onclick: () => choose(c.id) },
    h("span", {}, h("b", {}, c.name), h("span", { className: "quiet" }, [...c.fields.map(([k, v]) => `${k}: ${v}`), c.memo].filter(Boolean).join("・"))),
    h("span", { className: `state ${c.state}` }, STATES[c.state]), h("span", {}, `${amount(order === "today" ? c.today : c.month)} / ${amount(c.cap)}`)))),
    codes.length ? "" : h("li", { className: "quiet" }, known.codes.length ? "当てはまるコードはありません。" : "コードはまだありません。"));
}
/** @param {number | null} id */
async function choose(id) {
  chosen = id; usage = null; draw();
  if (id === null) return;
  $("one").scrollIntoView({ block: "nearest" });
  try { const u = await ask(`/api/codes/${id}/usage`); if (chosen === id) { usage = u; one(); } } catch (e) { say(why(e), true); }
}

function one() {
  const c = known?.codes.find((x) => x.id === chosen);
  $("one").hidden = !c; $("both").className = c ? "open" : "";
  if (!c || !known) { $("one").replaceChildren(); return; }
  const cap = capInput(c.cap), path = `/api/codes/${c.id}`, here = c.state === "used" || c.state === "stopped", over = c.state === "revoked" || c.state === "deleted";
  const fact = (/** @type {string} */ k, /** @type {string} */ v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  put($("one"),
    h("button", { id: "back", onclick: () => choose(null) }, "一覧へ戻る"),
    h("div", { className: "row" }, h("h2", {}, c.name), h("span", { className: `state ${c.state}` }, STATES[c.state]), h("button", { onclick: () => { const n = naming(c); open("名前などを編集", n.inside, "保存する", () => ask(`${path}/edit`, n.read()), { done: "保存しました。" }); } }, "編集")),
    c.memo && h("p", {}, c.memo),
    h("dl", {}, ...c.fields.map(([k, v]) => fact(k, v)), fact("今日", amount(c.today)), fact("今月", `${amount(c.month)}(上限の${share(c.month, c.cap)}、無料枠の${share(c.month, FREE)})`),
      fact("発行した日時", time(c.created)), c.used === null ? fact("使える期限", time(c.expires)) : fact("登録した日時", time(c.used)), fact("最後に使った日時", time(c.issued)), fact("使用量を調べた時刻", time(c.checked))),
    chart(),
    !over && h("form", { onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); void act(() => ask(`${path}/cap`, { cap: Number(cap.value) * GB }), "上限を変えました。"); } }, h("h3", {}, "1か月の上限"), h("div", { className: "row" }, h("label", { className: "unit" }, cap, "GB"), h("button", {}, "上限を変える"))),
    !over && h("p", { className: "note" }, NOTE),
    h("div", { className: "row" },
      c.state === "used" && h("button", { onclick: () => open("停止", [h("p", {}, `「${c.name}」の中継を止めます。使用中の中継も、数分のうちに切れます。直接の接続は、そのまま使えます。`)], "停止する", () => ask(`${path}/stop`, {}), { bad: true, done: "停止しました。" }) }, "停止"),
      c.state === "stopped" && h("button", { className: "main", onclick: () => act(() => ask(`${path}/start`, {}), "再開しました。") }, "再開"),
      here && h("button", { className: "bad", onclick: () => open("削除", [h("p", {}, `「${c.name}」の登録を削除します。元に戻せません。同じコードも、もう使えません。使用量の記録は12か月残ります。`)], "削除する", () => ask(`${path}/remove`, {}), { bad: true, done: "削除しました。" }) }, "削除"),
      c.state === "unused" && h("button", { className: "bad", onclick: () => open("取り消し", [h("p", {}, `まだ使っていない「${c.name}」のコードを、使えなくします。元に戻せません。`)], "取り消す", () => ask(`${path}/revoke`, {}), { bad: true, done: "取り消しました。" }) }, "取り消す")),
  );
}

function chart() {
  if (!usage || !known) return h("p", { className: "quiet" }, "使用量を読み込んでいます…");
  const { days, periods } = usage, at = new Map(days.map((d) => [d.day, d.bytes])), end = Date.parse(new Date(known.now).toISOString().slice(0, 10));
  const rows = monthly
    // A period is named after the month it begins in.
    ? periods.map((from, i) => ({ name: `${from.replaceAll("-", "/")}から`, bytes: days.reduce((n, d) => n + (d.day >= from && !(periods[i + 1] <= d.day) ? d.bytes : 0), 0) }))
    : Array.from({ length: 30 }, (_, i) => { const day = new Date(end - (29 - i) * DAY).toISOString().slice(0, 10); return { name: day.replaceAll("-", "/"), bytes: at.get(day) ?? 0 }; });
  const most = Math.max(1, ...rows.map((r) => r.bytes));
  return h("div", {}, h("div", { className: "row" }, h("h3", {}, monthly ? "月ごとの使用量(12か月)" : "日ごとの使用量(30日)"), h("button", { onclick: () => { monthly = !monthly; one(); } }, monthly ? "日ごとに見る" : "月ごとに見る")),
    h("div", { className: "bars", role: "img", ariaLabel: `最も多いところで${amount(Math.max(...rows.map((r) => r.bytes)))}` }, ...rows.map((r) => { const b = h("i", { title: `${r.name}: ${amount(r.bytes)}` }); b.style.height = `${r.bytes / most * 100}%`; return b; })),
    h("details", {}, h("summary", {}, "数値で見る"), h("table", {}, ...rows.filter((r) => r.bytes).reverse().map((r) => h("tr", {}, h("th", { scope: "row" }, r.name), h("td", {}, amount(r.bytes)))), rows.some((r) => r.bytes) ? "" : h("caption", {}, "使用量はありません。"))));
}

$("issue").onclick = issue;
$("again").onclick = () => act(async () => {}, "読み込み直しました。");
for (const id of ["find", "only", "order"]) $(id).oninput = list;
void act(async () => {}, "");
