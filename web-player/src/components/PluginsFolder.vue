<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { library } from "../core/page.ts";
import { PRESETS, type Resource, nameOfPreset } from "../core/plugin/bodies.ts";
import { type OfferedPlugin, offeredDescription } from "../core/plugin/offered.ts";
import type { PluginRow } from "../core/plugin/plugins.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { useActions } from "./actions.ts";
import ServerFolder from "./ServerFolder.vue";
import { addPlugins, soundFrom, usePluginActions } from "./pluginActions.ts";
import { sizeText } from "./pluginInfo.ts";

/** `Plugins` in the list: what comes from the site, and what the user added. Only the second folder goes to Google Drive. */
const { find } = defineProps<{ find: string }>();
const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), own = usePluginActions(), over = ref(false);
interface Folder { home: string; name: string; plugin?: PluginRow; places: { name: string; list: Resource[] }[]; users: number; size: number }
const wanted = (...words: string[]) => words.join(" ").toLowerCase().includes(find.trim().toLowerCase()), standard = computed(() => files.plugins.filter((p) => p.origin === "standard" && wanted(p.name)));
const offered = computed(() => files.offered.filter((o) => wanted(o.displayName, o.name, o.id, ...Object.values(o.descriptions), ...o.keywords)));
const installedOf = (o: OfferedPlugin) => files.plugins.find((p) => p.origin === "user" && p.plugin === o.id && !p.gone);
const folders = computed<Folder[]>(() => {
  const rows = files.plugins.filter((p) => p.origin === "user"), homes = new Set([...rows.filter((p) => !p.gone).map((p) => `user:${p.plugin}`), ...files.resources.map((r) => r.home)]);
  return [...homes].map((home): Folder => {
    const [origin, id] = home.split(":"), row = origin === "user" ? rows.find((p) => p.plugin === id) : undefined, plugin = row?.gone ? undefined : row, list = files.resources.filter((r) => r.home === home), places = [...new Set(list.map((r) => r.path.split("/")[0]))].sort((a, b) => Number(a === PRESETS) - Number(b === PRESETS));
    const name = origin === "standard" ? Object.values(files.catalog).find((e) => e.id === id)?.about?.name ?? id : origin === "former" ? t("folder.former", { name: id }) : row?.name ?? id;
    return { home, name, ...(plugin && { plugin }), users: plugin ? library.usersOf(id, files.shelf.songs).length : 0, size: (plugin?.size ?? 0) + list.reduce((n, r) => n + r.size, 0), places: places.map((p) => ({ name: p, list: list.filter((r) => r.path.startsWith(`${p}/`)) })) };
  }).filter((f) => wanted(f.name, ...f.places.flatMap((p) => p.list.map((r) => r.path)))).sort((a, b) => a.name.localeCompare(b.name));
});
const use = async (p: PluginRow) => (p.kind === "instrument" ? actions.newTrack(`+${p.plugin}`) : actions.newBus(await soundFrom(`+${p.plugin}`)));
const backed = computed(() => files.sync.mode !== "off" && files.device.syncPlugins);
const about = (f: Folder) => [f.plugin && `${f.plugin.version}${f.plugin.off ? ` · ${t("folder.isOff")}` : ""}`, sizeText(f.size), f.plugin && (f.users ? t("modules.users", { n: f.users }) : t("modules.unused"))].filter(Boolean).join(" · ");
const state = (sha256: string) => (files.away.has(sha256) ? t(files.sync.coming.has(sha256) ? "folder.coming" : "folder.away") : "");
const dropped = (e: DragEvent) => { over.value = false; const list = [...e.dataTransfer?.files ?? []].filter((f) => /\.(wasm|soraotoplug)$/i.test(f.name)); if (list.length) { e.preventDefault(); e.stopPropagation(); void addPlugins(list); } };
</script>

<template>
  <section class="plugs" :class="{ over }" :aria-label="t('folder.title')" @dragover.prevent="over = true" @dragleave="over = false" @drop="dropped">
    <details class="folder" data-folder="standard" open><summary>{{ t("folder.standard") }}<small>{{ t("folder.standardHint") }}</small></summary>
      <div v-for="p in standard" :key="p.id" class="item" :data-plugin-id="p.plugin" @contextmenu.prevent="own.pluginMenu(p, $event, () => {})">
        <button type="button" :title="p.vendor" @click="own.about(p)"><AppIcon name="plugins" /><span><b>{{ p.name }}</b><small>{{ p.version }} · {{ sizeText(p.size) }}</small></span></button>
        <IconButton small icon="more" :label="t('menu.of', { name: p.name })" @click="own.pluginMenu(p, $event.currentTarget as HTMLElement, () => {})" />
      </div>
      <p v-if="!standard.length" class="none">{{ t(find ? "explorer.nothing" : "folder.notYet") }}</p>
    </details>
    <details v-if="files.offered.length" class="folder" data-folder="offered" open><summary>{{ t("folder.offered") }}<small>{{ t("folder.offeredHint") }}</small></summary>
      <div v-for="o in offered" :key="o.id" class="offered-item" :data-offered-id="o.id">
        <div class="item">
          <button type="button" :title="o.author" @click="own.aboutOffered(o)"><AppIcon name="plugins" /><span><b>{{ o.displayName }}</b><small>{{ o.version }} · {{ sizeText(o.size) }}</small></span></button>
          <span v-if="installedOf(o) && installedOf(o)!.sha256 === o.sha256" class="dim offered-state">{{ t("folder.installed") }}</span>
          <button v-else-if="files.coming[o.id] === undefined" type="button" class="go offered-btn" :data-download="o.id" @click="own.getOffered(o)">{{ t(installedOf(o) ? "folder.update" : "folder.download") }}</button>
        </div>
        <p class="dim offered-desc">{{ offeredDescription(o, locale) }}</p>
        <div v-if="files.coming[o.id] !== undefined" class="job" :data-coming="o.id">
          <span>{{ t("folder.downloading") }} · {{ Math.floor(files.coming[o.id] * 100) }}%</span>
          <button type="button" class="link" @click="files.cancelOffered(o.id)">{{ t("folder.stop") }}</button>
          <progress max="1" :value="files.coming[o.id]" :aria-label="o.displayName" />
        </div>
      </div>
      <p v-if="!offered.length" class="none">{{ t(find ? "explorer.nothing" : "folder.offeredEmpty") }}</p>
    </details>
    <details class="folder" data-folder="user" open><summary>{{ t("folder.user") }}<small>{{ t(backed ? "folder.backed" : "folder.notBacked") }}</small></summary>
      <button v-if="!backed" type="button" class="link" @click="desk.settings = 'sync'">{{ t("folder.setUp") }}</button>
      <details v-for="f in folders" :key="f.home" class="plug" :data-home="f.home">
        <summary class="item"><span class="head"><AppIcon name="plugins" /><span><b :class="{ dim: f.plugin?.off }">{{ f.name }}</b><small>{{ about(f) }} {{ f.plugin && state(f.plugin.sha256) }}</small></span></span>
          <IconButton v-if="f.plugin" small icon="more" :label="t('menu.of', { name: f.name })" @click.prevent="own.pluginMenu(f.plugin, $event.currentTarget as HTMLElement, () => use(f.plugin!))" /></summary>
        <template v-for="p in f.places" :key="p.name"><h4>{{ p.name }}/</h4>
          <div v-for="r in p.list" :key="r.id" class="item" :data-file="r.path" @contextmenu.prevent="own.fileMenu(r, $event, actions.askName, actions.saveBlob)">
            <button type="button" @click="own.fileMenu(r, $event.currentTarget as HTMLElement, actions.askName, actions.saveBlob)"><span><b>{{ p.name === PRESETS ? nameOfPreset(r) : r.path.slice(p.name.length + 1) }}</b><small>{{ sizeText(r.size) }} {{ state(r.sha256) }}</small></span></button>
            <IconButton small icon="more" :label="t('menu.of', { name: r.path })" @click="own.fileMenu(r, $event.currentTarget as HTMLElement, actions.askName, actions.saveBlob)" />
          </div>
        </template>
        <div v-if="files.adding[f.home]" class="job" role="status" :data-adding="f.home">
          <span>{{ files.adding[f.home].share >= 0.95 ? t("screen.savingFileOf", { name: files.adding[f.home].name }) : t("screen.addingFileOf", { name: files.adding[f.home].name, percent: Math.floor(files.adding[f.home].share * 100) }) }}</span>
          <progress max="1" :value="files.adding[f.home].share < 0.95 ? files.adding[f.home].share : undefined" :aria-label="files.adding[f.home].name" />
        </div>
        <button v-if="!f.home.startsWith('former:') && !f.home.startsWith('url:')" type="button" class="link" :disabled="!!files.adding[f.home]" @click="own.addFile(f.home, f.name, $event.currentTarget as HTMLElement)">{{ files.adding[f.home] ? t("screen.addingFile") : `＋ ${t("folder.addFile")}` }}</button>
      </details>
      <p v-if="!folders.length" class="none">{{ t(find ? "explorer.nothing" : "folder.empty") }}</p>
    </details>
    <ServerFolder :find="find" />
  </section>
</template>
