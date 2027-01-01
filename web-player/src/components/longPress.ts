// A finger that stays opens the menu that the right button of a mouse opens.
// Android sends `contextmenu` by itself, after the time that the user has set there. WebKit on an iPhone or iPad never does,
// so the time is taken here, and every part of the screen still listens to `contextmenu` only.

/** Those of `UILongPressGestureRecognizer`: milliseconds to hold, and how far the finger may go meanwhile. */
const HOLD = 500, SLACK = 10;
/** An iPad says that it is a Mac. */
const SILENT = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** What a finger holds for another reason: text, sliders, links, and the menu itself. */
const OTHER = "input,textarea,select,a[href],[contenteditable=true],.menu";

/** Listens on the whole page. A part that needs the finger for itself, such as the keys of the piano, prevents the default of `pointerdown`. */
export function listenLongPress() {
  let finger: PointerEvent | null = null, waiting = 0, kept = false, opened = false;
  const calm = () => { clearTimeout(waiting); waiting = 0; };
  /** Ends what the finger has begun, such as the drag of a note, and the tap that would follow. */
  const end = (e: PointerEvent) => {
    opened = true;
    const at = e.target as Element;
    (at.isConnected ? at : document.body).dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: e.pointerId, pointerType: e.pointerType }));
  };
  const open = (e: PointerEvent) => {
    waiting = 0;
    const at = e.target as Element, { clientX, clientY } = e;
    if (at.isConnected && !at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY, button: 2 }))) end(e);
  };
  addEventListener("pointerdown", () => { calm(); finger = null; kept = opened = false; }, true);
  // After the parts of the screen, so that they can keep the finger.
  addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    finger = e; kept = e.defaultPrevented;
    if (SILENT && !kept && !(e.target as Element).closest(OTHER)) waiting = window.setTimeout(open, HOLD, e);
  });
  addEventListener("pointermove", (e) => { if (waiting && e.pointerId === finger!.pointerId && Math.hypot(e.clientX - finger!.clientX, e.clientY - finger!.clientY) > SLACK) calm(); }, true);
  for (const kind of ["pointerup", "pointercancel"]) addEventListener(kind, calm, true);
  // The event of the device itself. It must not open a second menu, nor one while the finger plays or draws.
  addEventListener("contextmenu", (e) => { if (!e.isTrusted || !finger) return; calm(); if (kept || opened) { e.preventDefault(); e.stopPropagation(); } }, true);
  addEventListener("contextmenu", (e) => { if (e.isTrusted && finger && !opened && e.defaultPrevented && !(e.target as Element).closest(OTHER)) end(finger); });
  // The finger that goes up would still press a mouse button there, which takes the focus from the menu, and click.
  addEventListener("touchend", (e) => { if (opened && e.cancelable) e.preventDefault(); }, { capture: true, passive: false });
}
