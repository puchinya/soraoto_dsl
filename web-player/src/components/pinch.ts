/** Two fingers on a view make it wider or narrower, and move it. */
interface Spot { x: number; y: number }
/** One pinch. `scale` counts from where it began, and `at` is the middle of the fingers on the screen. */
export interface Pinch { move(scale: number, at: Spot): void; end?(): void }

/** So near to each other, fingers tell no distance. */
const LEAST = 20;

/** `begin` is called with the middle of the fingers. What one finger had begun there ends, as if it had not been. Returns what stops it. */
export function listenPinch(on: HTMLElement, begin: (at: Spot) => Pinch): () => void {
  const held = new Map<number, EventTarget>();
  let now: (Pinch & { gap: number }) | null = null;
  const own = (e: TouchEvent) => [...e.touches].filter((f) => on.contains(f.target as Node));
  const look = ([a, b]: Touch[]) => ({ gap: Math.max(LEAST, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), at: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 } });
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || !e.isTrusted) return;
    // The second finger is no press of its own.
    if (held.size) e.stopImmediatePropagation();
    held.set(e.pointerId, e.target!);
  };
  const up = (e: PointerEvent) => { if (e.isTrusted) held.delete(e.pointerId); };
  const start = (e: TouchEvent) => {
    const all = own(e);
    if (all.length !== 2) { if (now) finish(); return; }
    if (e.cancelable) e.preventDefault();
    for (const [pointerId, target] of held) target.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId, pointerType: "touch" }));
    const { gap, at } = look(all);
    now = { gap, ...begin(at) };
  };
  const move = (e: TouchEvent) => {
    const all = own(e);
    if (!now || all.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const { gap, at } = look(all);
    now.move(gap / now.gap, at);
  };
  const finish = () => { const was = now; now = null; was?.end?.(); }, leave = (e: TouchEvent) => { if (own(e).length < 2) finish(); };
  on.addEventListener("pointerdown", down, true); addEventListener("pointerup", up, true); addEventListener("pointercancel", up, true);
  on.addEventListener("touchstart", start, { passive: false }); on.addEventListener("touchmove", move, { passive: false }); on.addEventListener("touchend", leave); on.addEventListener("touchcancel", leave);
  return () => {
    on.removeEventListener("pointerdown", down, true); removeEventListener("pointerup", up, true); removeEventListener("pointercancel", up, true);
    on.removeEventListener("touchstart", start); on.removeEventListener("touchmove", move); on.removeEventListener("touchend", leave); on.removeEventListener("touchcancel", leave);
  };
}
