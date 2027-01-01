<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { library } from "../core/page.ts";
import { titleOf } from "../core/library.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AudioFolder from "./AudioFolder.vue";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import PluginsFolder from "./PluginsFolder.vue";
import SyncState from "./SyncState.vue";
import { keysText, useActions } from "./actions.ts";
import { CLIENT } from "../core/sync/client.ts";
import { canOpen, openDrive } from "./choose.ts";
import { addPlugins } from "./pluginActions.ts";
import { ago } from "./words.ts";

const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), find = ref(""), byName = ref(false);
const wanted = (text: string) => text.toLowerCase().includes(find.value.trim().toLowerCase());
const songs = computed(() => files.shelf.songs.filter((s) => !s.gone).map((row) => ({ row, title: titleOf(row) || t("song.untitled") })).filter((s) => wanted(s.title)).sort((a, b) => (byName.value ? a.title.localeCompare(b.title, locale.value) : b.row.changed - a.row.changed)));
const modules = computed(() => files.shelf.modules.filter((m) => !m.gone && wanted(m.name)).sort((a, b) => a.name.localeCompare(b.name, locale.value)).map((row) => ({ row, users: library.users(row.name).length })));
const kinds = computed(() => { const out = new Map<string, NonNullable<typeof files.open.samples>[number][]>(); for (const s of files.open.samples ?? []) if (wanted(`${s.title} ${s.category} ${s.style ?? ""}`)) out.set(s.category, [...(out.get(s.category) ?? []), s]); return out; });
const gone = computed(() => [...files.shelf.songs.filter((s) => s.gone).map((row) => ({ table: "songs" as const, row, title: titleOf(row) || t("song.untitled") })), ...files.shelf.modules.filter((m) => m.gone).map((row) => ({ table: "modules" as const, row, title: row.name }))].sort((a, b) => b.row.gone! - a.row.gone!));
const isOpen = (id: string) => files.open.song?.id === id && files.open.sample === null;
function choose(id: string) { if (isOpen(id)) { desk.front = "song"; desk.narrow = "source"; void desk.device({ source: true }); } else void actions.openSong(id); leave(); }
/** A narrow screen shows the list over everything else. */
const leave = () => { if (matchMedia("(max-width:900px)").matches) void desk.device({ explorer: false }); };
const sort = (at: HTMLElement) => desk.openMenu(at, [{ label: t("explorer.byTime"), icon: byName.value ? undefined : "check", run: () => { byName.value = false; } }, { label: t("explorer.byName"), icon: byName.value ? "check" : undefined, run: () => { byName.value = true; } }, ...(CLIENT ? [null, { label: t("sync.openFolder"), icon: "outside" as const, off: !canOpen(), run: () => openDrive() }] : [])]);
const synced = computed(() => files.sync.mode !== "off" && files.device.syncSongs);
const shareText = () => t("modules.hint");
const TABS = [["project", "song"], ["plugins", "plugins"]] as const;
function keys(e: KeyboardEvent) { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault(); e.stopPropagation(); const i = files.device.shows === "project" ? 1 : 0; void desk.device({ shows: TABS[i][0] }); (e.currentTarget as HTMLElement).querySelectorAll("button")[i].focus(); }
const version = __PLAYER_VERSION__;
</script>

<template>
  <aside class="explorer" :aria-label="t('explorer.title')">
    <div class="brand"><IconButton icon="panel" :label="t('explorer.hide')" :hint="keysText('Mod+B')" @click="desk.device({ explorer: false })" /><button type="button" class="home" :title="t('welcome.open')" @click="desk.welcome = true; leave()"><img src="/icons/icon.svg" alt="" width="24" height="24" />Soraoto</button><small id="version" class="dim">{{ version }}</small></div>
    <template v-if="files.device.shows === 'project'"><button type="button" class="line" @click="actions.newSong(); leave()"><AppIcon name="add" />{{ t("song.new") }}</button>
    <button type="button" class="line" @click="actions.pickFile()"><AppIcon name="import" />{{ t("welcome.file") }}</button></template>
    <button v-else id="addPlugin" type="button" class="line" title=".wasm .soraotoplug" @click="addPlugins()"><AppIcon name="add" />{{ t("folder.add") }}</button>
    <div class="find"><input v-model="find" type="search" :placeholder="t('explorer.find')" :aria-label="t('explorer.find')" /></div>
    <div class="list" role="tabpanel" :aria-label="t(`explorer.${files.device.shows}`)">
      <p v-if="!files.shelf.safe" class="note" role="alert">{{ t("explorer.unsafe") }}</p>
      <p v-else-if="files.shelf.emptied && !files.shelf.songs.length" class="note" role="alert">{{ t("explorer.emptied") }}</p>
      <PluginsFolder v-if="files.device.shows === 'plugins'" :find="find" />
      <template v-else>
      <h3><span>{{ t("explorer.songs") }}</span><IconButton small icon="more" :label="t('menu.of', { name: t('explorer.songs') })" @click="sort($event.currentTarget as HTMLElement)" /></h3>
      <template v-for="s in songs" :key="s.row.id"><div class="item" :class="{ on: isOpen(s.row.id) }" :data-song="s.row.id" @contextmenu.prevent="actions.songMenu(s.row, $event)">
        <button type="button" :aria-current="isOpen(s.row.id)" :title="s.title" @click="choose(s.row.id)"><AppIcon name="song" /><span><b>{{ s.title }}</b><small>{{ ago(s.row.changed) }}</small></span><SyncState v-if="synced" :of="`song:${s.row.id}`" /></button>
        <IconButton small icon="more" :label="t('menu.of', { name: s.title })" @click="actions.songMenu(s.row, $event.currentTarget as HTMLElement)" />
      </div><AudioFolder v-if="isOpen(s.row.id)" :song="s.row.id" /></template>
      <p v-if="!songs.length" class="none">{{ t(find ? "explorer.nothing" : "explorer.noSongs") }}</p>
      <h3 :title="shareText()"><span>{{ t("modules.title") }}</span><IconButton id="newModule" small icon="add" :label="t('modules.add')" @click="actions.newModule()" /></h3>
      <div v-for="m in modules" :key="m.row.id" class="item" :class="{ on: files.open.module?.id === m.row.id }" :data-module="m.row.name" @contextmenu.prevent="actions.moduleMenu(m.row, $event)">
        <button type="button" :title="m.row.name" @click="actions.openModule(m.row.id); leave()"><AppIcon name="module" /><span><b>{{ m.row.name.replace(/\.soraoto$/, "") }}</b><small>{{ m.users ? t("modules.users", { n: m.users }) : t("modules.unused") }}</small></span><SyncState v-if="synced" :of="`module:${m.row.id}`" /></button>
        <IconButton small icon="more" :label="t('menu.of', { name: m.row.name })" @click="actions.moduleMenu(m.row, $event.currentTarget as HTMLElement)" />
      </div>
      <p v-if="!modules.length" class="none">{{ t(find ? "explorer.nothing" : "modules.hint") }}</p>
      <h3><span>{{ t("explorer.samples") }}</span></h3>
      <template v-for="[kind, list] in kinds" :key="kind">
        <h4>{{ kind }}</h4>
        <div v-for="s in list" :key="s.id" class="item one" :class="{ on: files.open.sample === s.id }"><button type="button" :aria-current="files.open.sample === s.id" :title="[s.title, s.style, s.tempo && `${s.tempo} BPM`].filter(Boolean).join(' · ')" :data-sample="s.id" @click="actions.openSample(s.id); leave()"><span><b>{{ s.title }}</b></span></button></div>
      </template>
      <details v-if="gone.length" class="bin"><summary>{{ t("explorer.bin", { n: gone.length }) }}</summary>
        <div v-for="g in gone" :key="g.row.id" class="item"><button type="button" @click="(g.table === 'songs' ? actions.songMenu : actions.moduleMenu)(g.row as never, $event.currentTarget as HTMLElement)"><AppIcon :name="g.table === 'songs' ? 'song' : 'module'" /><span><b>{{ g.title }}</b><small>{{ ago(g.row.gone!) }}</small></span></button></div>
      </details>
      </template>
    </div>
    <div class="seg shows" role="tablist" :aria-label="t('explorer.title')" @keydown="keys"><IconButton v-for="[id, icon] in TABS" :key="id" :icon="icon" :label="t(`explorer.${id}`)" role="tab" :aria-selected="files.device.shows === id" :tabindex="files.device.shows === id ? 0 : -1" :pressed="files.device.shows === id" :data-shows="id" @click="desk.device({ shows: id })" /></div>
    <div class="end"><SyncState @click="desk.settings = 'sync'" /><IconButton icon="settings" :label="t('settings.title')" :hint="keysText('Mod+,')" @click="desk.settings = 'start'" /></div>
  </aside>
</template>
