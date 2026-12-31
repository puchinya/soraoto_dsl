// Draws the bars of a whole song above its rows: the names of the sections, and as many numbers as there is room for.
import { type Ground, barAt, widthOf } from "../edit/ground.ts";
import type { look } from "./theme.ts";

export function drawSong(c: CanvasRenderingContext2D, ground: Ground, seen: { x: number; width: number }, zoom: number, height: number, l: (typeof look)["value"]) {
  const all = ground.bars, begin = barAt(all, seen.x / zoom), right = seen.x + seen.width;
  /** Where the next words can be. What does not fit is left out. */
  let free = -Infinity;
  const rule = (x: number) => { const y = x < free ? 16 : 0; c.fillRect(x, y, 1, height - y); };
  // The name of a section stays in view while the section does.
  for (let i = Math.max(0, all.findLastIndex((b, n) => n <= begin && b.name)); i < all.length;) {
    const next = all.findIndex((b, n) => n > i && b.name), x = all[i].at.value * zoom, end = (next < 0 ? widthOf(ground) : all[next].at.value) * zoom, at = Math.max(x, seen.x) + 5;
    if (x > right) break;
    const name = all[i].name ?? "";
    c.font = "700 11px system-ui, sans-serif";
    c.fillStyle = l.high; rule(x);
    let named = false;
    if (name) { const wide = c.measureText(name).width; if (at >= free && at + wide < end - 3) { c.fillText(name, at, 9); free = at + wide + 8; named = true; } }
    c.font = "11px system-ui, sans-serif";
    for (let k = i; k < (next < 0 ? all.length : next); k++) {
      const b = all[k], p = b.at.value * zoom, w = b.size.value * zoom;
      if (p > right) break;
      if (p + w < seen.x) continue;
      if (k > i && w > 5) { c.fillStyle = l.line; rule(p); }
      const label = b.n > 0 ? String(b.n) : "", room = c.measureText(label).width;
      // The first number of a section goes behind its name.
      const to = k === i && named && p >= seen.x - 1 && free + room + 4 < end ? free : p + 4;
      if (label && to >= free) { c.fillStyle = l.text; c.fillText(label, to, 9); free = to + room + 10; }
    }
    if (next < 0) break;
    i = next;
  }
}
