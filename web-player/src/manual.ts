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
/** On a phone the search is an icon, and opens over the top bar. */
const bar = document.querySelector(".bar")!, seek = bar.querySelector<HTMLButtonElement>(".seek")!;
function seeking(open: boolean) { bar.classList.toggle("seeking", open); seek.ariaExpanded = String(open); if (open) field.focus(); else list.hidden = true; }
form.hidden = seek.hidden = false;
seek.addEventListener("click", () => seeking(true));
form.querySelector(".leave")!.addEventListener("click", () => { seeking(false); seek.focus(); });
field.addEventListener("focus", () => void load().catch(() => {}), { once: true });
field.addEventListener("input", () => void show());
form.addEventListener("submit", (e) => { e.preventDefault(); void show().then(() => list.querySelector("a")?.focus()); });
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!list.hidden) { list.hidden = true; field.focus(); }
  else if (bar.classList.contains("seeking")) { seeking(false); seek.focus(); }
});
document.addEventListener("click", (e) => { const at = e.target as Element; if ((!form.contains(at) && !seek.contains(at)) || at.closest("#found a")) seeking(false); });
