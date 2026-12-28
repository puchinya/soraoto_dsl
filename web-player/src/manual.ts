// The public pages of the manual: the contents and the search. Everything stays in the browser.
import "./contents.ts";
import { type Manual, type PackedManual, search, unpacked } from "./core/manual.ts";

const form = document.querySelector<HTMLFormElement>("#find")!, field = form.querySelector("input")!, list = document.querySelector<HTMLElement>("#found")!, language = document.documentElement.lang;
let manual: Promise<Manual> | undefined;
const load = () => (manual ??= fetch(`/manual/${language}.json`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<PackedManual>; }).then(unpacked).catch((e) => { manual = undefined; throw e; }));
function make<Name extends keyof HTMLElementTagNameMap>(name: Name, text = "", ...inside: Node[]) { const e = document.createElement(name); e.textContent = text; e.append(...inside); return e; }

async function show() {
  const query = field.value;
  if (!query.trim()) { list.hidden = true; return; }
  let found;
  try { found = search(await load(), query); } catch { list.hidden = false; list.replaceChildren(make("p", list.dataset.failed)); return; }
  // Something else was typed while the manual came.
  if (query !== field.value) return;
  list.hidden = false;
  list.replaceChildren(make("p", list.dataset[found.length ? "some" : "none"]!.replace("{n}", String(found.length))), ...found.map((f) => {
    const text = make("span"), link = make("a", "", make("b", f.heading ? `${f.title} › ${f.heading}` : f.title), text);
    for (const p of f.text) text.append(make(p.hit ? "mark" : "span", p.text));
    link.href = `/manual/${language}/${f.page}/${f.section ? `#${f.section}` : ""}`;
    return link;
  }));
}
form.hidden = false;
field.addEventListener("focus", () => void load().catch(() => {}), { once: true });
field.addEventListener("input", () => void show());
form.addEventListener("submit", (e) => { e.preventDefault(); void show().then(() => list.querySelector("a")?.focus()); });
addEventListener("keydown", (e) => { if (e.key === "Escape" && !list.hidden) { list.hidden = true; field.focus(); } });
document.addEventListener("click", (e) => { if (!form.contains(e.target as Node)) list.hidden = true; });
