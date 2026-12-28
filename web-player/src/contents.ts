// The contents at the left of the public pages. Without this script they are always there on a wide window, and open by their link on a narrow one.
const root = document.documentElement, side = document.querySelector<HTMLElement>("#contents")!, narrow = matchMedia("(max-width:900px)"), KEPT = "contents";
/** A link that works without scripts becomes a button. */
function button(link: HTMLElement) {
  const b = document.createElement("button");
  b.type = "button"; b.className = link.className; b.append(...link.childNodes);
  if (link.ariaLabel) b.ariaLabel = link.ariaLabel;
  link.replaceWith(b); return b;
}
const toggle = button(document.querySelector<HTMLElement>("a.menu")!), close = button(side.querySelector<HTMLElement>("a.shut")!), behind = document.querySelectorAll<HTMLElement>(".bar,main");
toggle.setAttribute("aria-controls", side.id);
const kept = () => { try { return sessionStorage.getItem(KEPT); } catch { return null; } };
const opened = () => root.dataset.contents === "open";

function show(open: boolean) {
  root.dataset.contents = open ? "open" : "shut"; toggle.ariaExpanded = String(open);
  const over = open && narrow.matches;
  for (const e of behind) e.inert = over;
  if (!open) return;
  // The page that is read is in sight, and only the contents scroll for it.
  const now = side.querySelector<HTMLElement>("[aria-current]");
  if (now) side.scrollTop += now.getBoundingClientRect().top - side.getBoundingClientRect().top - side.clientHeight / 3;
  if (over) (now ?? close).focus({ preventScroll: true });
}
/** How a page begins: a narrow window has no room beside the text. */
const begin = () => show(!narrow.matches && kept() !== "shut");

begin();
narrow.addEventListener("change", begin);
/** Only the choice on a wide window goes on to the next page. */
const choose = (open: boolean) => { show(open); if (!open) toggle.focus(); if (!narrow.matches) try { sessionStorage.setItem(KEPT, root.dataset.contents!); } catch { /* It holds for this page. */ } };
toggle.addEventListener("click", () => choose(!opened()));
close.addEventListener("click", () => choose(false));
document.querySelector(".veil")!.addEventListener("click", () => choose(false));
addEventListener("keydown", (e) => { if (e.key === "Escape" && narrow.matches && opened()) choose(false); });
export {};
