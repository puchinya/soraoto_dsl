import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";
import { bodies, catalog as loadCatalog, library, materials, offered as loadOffered, plugins as folder, studio, sync } from "../core/page.ts";
import type { Resource } from "../core/plugin/bodies.ts";
import type { OfferedPlugin } from "../core/plugin/offered.ts";
import type { PluginRow } from "../core/plugin/plugins.ts";
import type { Catalog } from "../../../engine/compiler/index.ts";

/** What the browser keeps and which files are open. */
export const useLibrary = defineStore("library", () => {
  const shelf = shallowRef(library.shelf), open = shallowRef(studio.desk), catalog = shallowRef<Catalog>({}), synced = shallowRef(sync.state);
  const offered = shallowRef<readonly OfferedPlugin[]>([]), coming = ref<Record<string, number>>({}), adding = ref<Record<string, { name: string; share: number }>>({});
  const aborts = new Map<string, AbortController>();
  library.listen((next) => { shelf.value = next; });
  studio.listen((next) => { open.value = next; });
  sync.listen((next) => { synced.value = next; });
  loadCatalog().then((c) => { catalog.value = c; }, () => {});
  loadOffered().then((list) => { offered.value = list; }, () => {});
  // The folder `Plugins`. `away` are the contents that are still on another device.
  const plugins = shallowRef<readonly PluginRow[]>([]), resources = shallowRef<readonly Resource[]>([]), away = shallowRef<ReadonlySet<string>>(new Set());
  let turn = 0;
  const look = async () => {
    const mine = ++turn, [p, r] = await Promise.all([folder.all(), bodies.all()]), gone = new Set<string>();
    for (const { sha256 } of [...p.filter((x) => !x.gone), ...r]) if (!await bodies.get(sha256)) gone.add(sha256);
    if (mine === turn) [plugins.value, resources.value, away.value] = [p, r, gone];
  };
  bodies.listen(() => void look().catch(() => {}));
  void look().catch(() => {});
  async function downloadOffered(entry: OfferedPlugin) {
    if (aborts.has(entry.id)) return;
    const ctrl = new AbortController();
    aborts.set(entry.id, ctrl);
    coming.value = { ...coming.value, [entry.id]: 0 };
    try {
      return await folder.downloadOffered(entry, {
        signal: ctrl.signal,
        progress: (share) => { coming.value = { ...coming.value, [entry.id]: share }; },
      });
    } finally {
      aborts.delete(entry.id);
      const next = { ...coming.value };
      delete next[entry.id];
      coming.value = next;
    }
  }
  function cancelOffered(id: string) { aborts.get(id)?.abort(); }
  function setAdding(home: string, state: { name: string; share: number } | null) {
    const next = { ...adding.value };
    if (state) next[home] = state; else delete next[home];
    adding.value = next;
  }
  /** Contents of audio files that are not in this browser. */
  const gone = shallowRef(materials.away);
  materials.listen(() => { gone.value = materials.away; });
  return { gone, assetsOf: (song: string) => library.assetsOf(song), plugins, resources, away, offered, coming, adding, downloadOffered, cancelOffered, setAdding, shelf, open, catalog, sync: synced, settings: computed(() => shelf.value.settings), device: computed(() => shelf.value.device) };
});
