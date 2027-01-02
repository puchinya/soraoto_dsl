/** Safari of iOS tells no double click where a page handles the touches itself. Two quick taps at one place become one here. Where the browser tells it by itself, only the first of both is heard. */
const TIME = 400, NEAR = 24, MOVED = 10, LATE = 60;

interface Tap { on: EventTarget | null; x: number; y: number; at: number }

export function listenDoubleTap() {
  let down: Tap | null = null, last: Tap | null = null, /** When the browser told one by itself, and when this did. */ heard = -Infinity, told = -Infinity;
  const far = (a: Tap, e: PointerEvent, most: number) => Math.hypot(e.clientX - a.x, e.clientY - a.y) > most;
  addEventListener("pointerdown", (e) => {
    // A second finger makes it a pinch.
    if (e.pointerType !== "touch" || !e.isPrimary) { down = last = null; return; }
    down = { on: e.target, x: e.clientX, y: e.clientY, at: e.timeStamp };
  }, { capture: true, passive: true });
  addEventListener("pointercancel", () => { down = last = null; }, { capture: true, passive: true });
  addEventListener("pointerup", (e) => {
    const first = last, tap = down; down = last = null;
    if (!tap || e.pointerType !== "touch" || far(tap, e, MOVED) || e.timeStamp - tap.at > TIME) return;
    if (!first || first.on !== tap.on || far(first, e, NEAR) || tap.at - first.at > TIME) { last = tap; return; }
    const on = tap.on, { clientX, clientY } = e, since = performance.now();
    // After the click of the second tap, as with a mouse.
    setTimeout(() => {
      if (heard >= since || !(on instanceof Element) || !on.isConnected) return;
      told = performance.now();
      on.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, composed: true, view: window, detail: 2, clientX, clientY }));
    }, LATE);
  }, { capture: true, passive: true });
  addEventListener("dblclick", (e) => {
    if (!e.isTrusted) return;
    // The one of the browser came late. Two quick ones of a mouse are both heard.
    if (performance.now() - told < TIME) { told = -Infinity; e.stopImmediatePropagation(); e.preventDefault(); } else heard = performance.now();
  }, { capture: true });
}
