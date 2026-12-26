// What the keys of the whole screen do.
import { session, studio } from "../core/page.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useActions } from "./actions.ts";
import { hands } from "./origin.ts";
import { nextSection, repeatSection } from "./transport.ts";

/** The groups of the page that shows them. */
export const KEYS: { group: string; keys: [keys: string, what: string][] }[] = [
  { group: "play", keys: [["Space", "toggle"], ["Esc", "stop"], ["Home", "first"], ["[ ]", "sections"], ["L", "loop"], ["K", "click"], ["Shift+↔", "range"]] },
  { group: "notes", keys: [["Enter", "put"], ["Drag", "frame"], ["↑ ↓ ← →", "move"], ["Shift+↑ ↓", "octave"], ["Alt+Drag", "copyDrag"], ["Delete", "erase"], ["Mod+A", "all"], ["Mod+D", "twice"]] },
  { group: "singing", keys: [["1 – 5", "tools"], ["Enter", "word"], ["Double-click", "word"], ["Tab", "nextWord"], ["Shift+Tab", "lastWord"], ["Shift+Z", "wordsLater"], ["Shift+A", "wordsEarlier"]] },
  { group: "edit", keys: [["Mod+Z", "undo"], ["Shift+Mod+Z", "redo"], ["Mod+C", "copy"], ["Mod+X", "cut"], ["Mod+V", "paste"], ["Shift+Click", "clips"], ["Mod+Enter", "apply"]] },
  { group: "screen", keys: [["Mod+S", "keep"], ["Shift+Mod+S", "save"], ["Mod+B", "explorer"], ["Mod+,", "settings"], ["?", "keys"], ["Shift+Drag", "fine"], ["Double-click", "number"]] },
];
const WRITING = "input:not([type=range]):not([type=checkbox]),textarea,select,[contenteditable=true]";

export function useShortcuts() {
  const desk = useDesk(), files = useLibrary(), actions = useActions();
  return (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const at = e.target instanceof HTMLElement ? e.target : document.body, mod = e.metaKey || e.ctrlKey, key = e.key.length === 1 ? e.key.toLowerCase() : e.key, writing = at.matches(WRITING) || !!at.closest("[contenteditable=true]"), open = !!document.querySelector("dialog[open]");
    const run = (f: () => unknown) => { e.preventDefault(); void f(); };
    if (mod && !open) {
      if (key === "s") return run(() => { if (files.open.song) { if (e.shiftKey) actions.saveSong(desk.source, desk.title); else void studio.save(); } });
      if (key === "b") return run(() => desk.device({ explorer: !files.device.explorer }));
      if (key === ",") return run(() => { desk.settings = "start"; });
    }
    if (writing || open || desk.menu || desk.welcome || !session.document) return;
    if (mod) {
      const now = hands.now, notes = desk.tab === "notes" && !at.closest("[data-clip]") && now?.chosen() ? now : null;
      if (key === "z") return run(() => (e.shiftKey ? session.redo() : session.undo()));
      if (key === "y") return run(() => session.redo());
      if (key === "c" && !getSelection()?.toString()) return run(() => (notes ? notes.copy() : actions.copyClips()));
      if (key === "x") return run(() => { if (notes) notes.cut(); else if (actions.copyClips()) void actions.dropClips(); });
      if (key === "v") return run(() => { if (at.closest("[data-clip]") || desk.tab !== "notes" || !now?.paste()) void actions.pasteClips(); });
      if (key === "d" && now) return run(() => now.twice());
      if (key === "a" && now) return run(() => now.all());
      return;
    }
    if (e.altKey) return;
    if (desk.tab === "notes" && !at.closest("[data-clip]") && hands.now?.key?.(e)) return e.preventDefault();
    // A button that the keyboard chose keeps its own keys.
    if (key === " ") { if (!at.matches("button:focus-visible,summary,input,[role=slider]")) run(() => session.toggle()); return; }
    if (key === "Escape") { if (hands.now?.clear() || desk.clips.size) return run(() => { desk.clips = new Set(); }); return run(() => session.stop()); }
    if (key === "Home") return run(() => session.seek(0));
    if (key === "[") return run(() => nextSection(-1));
    if (key === "]") return run(() => nextSection(1));
    if (key === "l") return run(repeatSection);
    if (key === "k") return run(() => desk.device({ click: !files.device.click }));
    if (key === "?") return run(() => { desk.settings = "keys"; });
    if (key === "Delete" || key === "Backspace") return run(() => { if (!desk.clips.size && !at.closest("[data-clip]") && desk.tab === "notes" && hands.now?.chosen()) hands.now.erase(); else void actions.dropClips(); });
  };
}
