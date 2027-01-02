import { computed } from "vue";
import { parse } from "../../../engine/compiler/parser.ts";
import { studio } from "../core/page.ts";
import { type Card, ownCard, ownMakers } from "../edit/accompany.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";

/** Cards for the macros of the song and of its shared modules. The ones of the song come first, as they do in the language. */
export function useOwnMakers() {
  const desk = useDesk(), files = useLibrary();
  return computed<Card[]>(() => {
    void files.shelf.modules;
    const cards = new Map(ownMakers(desk.file).map((n) => [n, ownCard(n)]));
    for (const module of studio.used()) for (const n of ownMakers(parse(studio.textOfModule(module) ?? "").file)) if (!cards.has(n)) cards.set(n, ownCard(n, module.replace(/\.soraoto$/, "")));
    return [...cards.values()];
  });
}
