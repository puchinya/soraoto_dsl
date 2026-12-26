import { defineStore } from "pinia";
import { computed, shallowRef } from "vue";
import { catalog as loadCatalog, library, studio, sync } from "../core/page.ts";
import type { Catalog } from "../../../engine/compiler/index.ts";

/** What the browser keeps and which files are open. */
export const useLibrary = defineStore("library", () => {
  const shelf = shallowRef(library.shelf), open = shallowRef(studio.desk), catalog = shallowRef<Catalog>({}), synced = shallowRef(sync.state);
  library.listen((next) => { shelf.value = next; });
  studio.listen((next) => { open.value = next; });
  sync.listen((next) => { synced.value = next; });
  loadCatalog().then((c) => { catalog.value = c; }, () => {});
  return { shelf, open, catalog, sync: synced, settings: computed(() => shelf.value.settings), device: computed(() => shelf.value.device) };
});
