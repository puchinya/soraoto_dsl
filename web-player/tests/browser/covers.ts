import type { Page } from "@playwright/test";

/** What lies over a place of an element: "" when it is the element itself, otherwise the names of what covers it, from the inside to the outside. A test compares it with "", so that a failure says what was in the way. `x` and `y` count from the left and the top, or from the other side when they are negative. */
export const covers = (page: Page, selector: string, x: number, y: number) => page.evaluate(({ selector, x, y }) => {
  const own = document.querySelector(selector);
  if (!own) return `no ${selector}`;
  const r = own.getBoundingClientRect(), names: string[] = [];
  for (let e = document.elementFromPoint(x < 0 ? r.right + x : r.x + x, y < 0 ? r.bottom + y : r.y + y); e; e = e.parentElement) {
    if (e === own) return "";
    names.push(e.tagName.toLowerCase() + (e.id && `#${e.id}`) + [...e.classList].map((c) => `.${c}`).join(""));
  }
  return names.join(" < ") || "outside of the window";
}, { selector, x, y });
