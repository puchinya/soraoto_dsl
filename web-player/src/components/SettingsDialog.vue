<script setup lang="ts">
import { canOpen, openDrive } from "./choose.ts";
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { choosesSink } from "../core/audio.ts";
import { type Device, FIRST } from "../core/library.ts";
import { type Keyboard, MidiKeys } from "../core/midi.ts";
import { connect, disconnect, midi, sync } from "../core/page.ts";
import { CLIENT, DRIVE_FOLDER } from "../core/sync/client.ts";
import { LANGUAGES, type Language, setLanguage } from "../i18n/index.ts";
import { VIEWS, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import BufferSettings from "./BufferSettings.vue";
import IconButton from "./IconButton.vue";
import LegalLinks from "./LegalLinks.vue";
import LogView from "./LogView.vue";
import SettingRow from "./SettingRow.vue";
import { keysText } from "./actions.ts";
import type { Icon } from "./icons.ts";
import { KEYS, keysIn } from "./keys.ts";
import { hear } from "./listen.ts";
import { PITCHED, soundLabel } from "./sounds.ts";
import { ago } from "./words.ts";

const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), box = ref<HTMLDialogElement>(), used = ref("");
const PAGES: [page: string, icon: Icon][] = [["start", "settings"], ["display", "display"], ["editing", "editing"], ["audio", "sound"], ["keys", "keys"], ["sync", "sync"], ["log", "history"], ["app", "info"]];
const LENGTHS = ["1/1", "1/2", "1/4", "1/8", "1/16"];
watch(() => desk.settings, async (page) => { if (!page) { box.value?.close(); return; } await nextTick(); if (!box.value!.open) box.value!.showModal(); }, { flush: "post" });
const syncNote = computed(() => { const s = files.sync, n = s.pending.size; return [s.mode === "failed" ? t(`trouble.${s.trouble ?? "other"}`) : s.mode === "again" ? t("sync.againNote") : "", n && s.mode !== "off" ? t("sync.pending", { n }) : "", s.at && s.mode !== "off" ? t("sync.last", { when: ago(s.at) }) : ""].filter(Boolean).join(" · "); });
// Where the sound goes. A browser tells the names only to a page that may use the microphone.
const sinks = shallowRef<{ value: string; label: string }[]>([]), refused = ref("");
const outputs = computed(() => { const { sink } = files.device; return [{ value: "", label: t("output.usual") }, ...sinks.value, ...(sink && !sinks.value.some((s) => s.value === sink) ? [{ value: sink, label: t("output.chosen") }] : [])]; });
async function listSinks(ask: boolean) {
  refused.value = "";
  const list = async () => { sinks.value = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput" && d.label && d.deviceId && d.deviceId !== "default").map((d) => ({ value: d.deviceId, label: d.label })); };
  try { await list(); if (ask && !sinks.value.length) { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((track) => track.stop()); await list(); } } catch { refused.value = t("output.refused"); }
}
// Keyboards
const keyboards = shallowRef<Keyboard[]>([]), noKeys = ref(""), keyboardList = computed(() => { const { midi: id } = files.device; return [{ value: "", label: t("midi.none") }, { value: "all", label: t("midi.all") }, ...keyboards.value.map((k) => ({ value: k.id, label: k.name })), ...(id && id !== "all" && !keyboards.value.some((k) => k.id === id) ? [{ value: id, label: t("midi.away") }] : [])]; });
midi.changed = () => { keyboards.value = midi.list; };
async function chooseKeys(id: string) {
  noKeys.value = "";
  try { if (id) await midi.open(); keyboards.value = midi.list; await desk.device({ midi: id }); } catch { noKeys.value = t("midi.refused"); await desk.device({ midi: "" }); }
}
watch(() => desk.settings, (page) => { if (page !== "audio") return; if (choosesSink()) void listSinks(false); keyboards.value = midi.list; });
async function choose(change: Partial<Device>) { await desk.device(change); await sync.look(); sync.soon(); }
async function measure() { const e = await navigator.storage?.estimate?.().catch(() => null); used.value = e?.usage === undefined || e === null ? t("settings.unknown") : `${(e.usage / 1e6).toFixed(1)} MB`; }
const words = (keys: string) => keysIn(keysText(keys), { space: t("keys.space"), press: t("keys.press"), drag: t("keys.drag"), double: t("keys.double") });
</script>

<template>
  <dialog ref="box" class="settings" aria-labelledby="settingsTitle" @close="desk.settings = null" @click="$event.target === box && box.close()">
    <template v-if="desk.settings">
      <div class="head"><h2 id="settingsTitle">{{ t("settings.title") }}</h2><span class="dim">{{ t("settings.about") }}</span><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" hint="Esc" @click="desk.settings = null" /></div>
      <div class="two">
        <nav :aria-label="t('settings.kinds')"><button v-for="[p, icon] in PAGES" :key="p" type="button" :data-page="p" :aria-current="desk.settings === p ? 'page' : undefined" @click="desk.settings = p"><AppIcon :name="icon" />{{ t(`settings.${p}`) }}</button></nav>
        <div class="page">
          <template v-if="desk.settings === 'start'">
            <SettingRow :label="t('settings.begin')" :note="t('settings.beginNote')" :value="files.settings.start" :options="[{ value: 'welcome', label: t('settings.beginWelcome') }, { value: 'last', label: t('settings.beginLast') }]" @choose="desk.setting({ start: $event as 'last' })" />
            <SettingRow :label="t('settings.view')" :value="files.settings.view" :options="VIEWS.map((v) => ({ value: v, label: t(`views.${v}`) }))" @choose="desk.setting({ view: $event as 'mixer' })" />
            <SettingRow :label="t('settings.language')" :note="t('settings.deviceOnly')" :value="locale" :options="Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))" @choose="setLanguage($event as Language)" />
            <SettingRow :label="t('settings.reset')" :note="t('settings.resetNote')"><button type="button" @click="desk.setting(FIRST)">{{ t("settings.resetDo") }}</button></SettingRow>
          </template>
          <template v-else-if="desk.settings === 'display'">
            <SettingRow :label="t('settings.size')" :value="files.settings.size" :options="['12', '13', '14', '15', '17'].map((v) => ({ value: v, label: `${v} px` }))" @choose="desk.setting({ size: $event })" />
            <SettingRow :label="t('theme.title')" :value="files.settings.theme" :options="(['dark', 'light', 'system'] as const).map((v) => ({ value: v, label: t(`theme.${v}`) }))" @choose="desk.setting({ theme: $event as 'dark' })" />
            <SettingRow :label="t('settings.names')" :note="t('settings.namesNote')" :on="files.settings.names" @toggle="desk.setting({ names: $event })" />
            <SettingRow :label="t('settings.follow')" :on="files.settings.follow" @toggle="desk.setting({ follow: $event })" />
            <SettingRow :label="t('notes.scale')" :on="files.settings.scale" @toggle="desk.setting({ scale: $event })" />
            <SettingRow :label="t('notes.tones')" :on="files.settings.tones" @toggle="desk.setting({ tones: $event })" />
            <SettingRow :label="t('notes.others')" :on="files.settings.others" @toggle="desk.setting({ others: $event })" />
            <SettingRow :label="t('settings.areas')" :note="t('settings.deviceOnly')"><button type="button" @click="desk.device({ top: 46, code: 380 })">{{ t("settings.areasDo") }}</button></SettingRow>
          </template>
          <template v-else-if="desk.settings === 'editing'">
            <SettingRow :label="t('settings.length')" :note="t('settings.lengthNote')" :value="files.settings.length" :options="LENGTHS.map((v) => ({ value: v, label: v }))" @choose="desk.setting({ length: $event })" />
            <SettingRow :label="t('settings.cell')" :value="files.settings.cell" :options="['x', 'X', 'g'].map((v) => ({ value: v, label: t(`cells.${v}`) }))" @choose="desk.setting({ cell: $event })" />
            <SettingRow :label="t('settings.details')" :on="files.settings.details" @toggle="desk.setting({ details: $event })" />
            <SettingRow :label="t('settings.jump')" :note="t('settings.jumpNote')" :on="files.settings.jump" @toggle="desk.setting({ jump: $event })" />
          </template>
          <template v-else-if="desk.settings === 'audio'">
            <p class="later">{{ t("settings.audioNote") }}</p>
            <SettingRow v-if="choosesSink()" :label="t('output.title')" :note="refused || (sinks.length ? '' : t('output.note'))"><span class="da"><select :value="files.device.sink" :aria-label="t('output.title')" @change="desk.device({ sink: ($event.target as HTMLSelectElement).value })"><option v-for="o in outputs" :key="o.value" :value="o.value">{{ o.label }}</option></select><button v-if="!sinks.length" type="button" @click="listSinks(true)">{{ t("output.list") }}</button></span></SettingRow>
            <SettingRow v-else :label="t('output.title')" :note="t('output.cannot')"><span class="dim">{{ t("output.usual") }}</span></SettingRow>
            <SettingRow :label="t('output.latency')" :note="t('output.latencyNote')" :value="files.device.latency" :options="(['interactive', 'balanced', 'playback'] as const).map((v) => ({ value: v, label: t(`latency.${v}`) }))" @choose="desk.device({ latency: $event as 'balanced' })" />
            <BufferSettings />
            <SettingRow :label="t('output.limit')" :note="t('output.limitNote')" :value="String(files.device.limit)" :options="[0, -3, -6, -9, -12, -18, -24].map((v) => ({ value: String(v), label: v ? `${v} dB` : t('output.full') }))" @choose="desk.device({ limit: Number($event) })" />
            <SettingRow v-if="MidiKeys.there" :label="t('midi.title')" :note="noKeys || t('midi.note')" :value="files.device.midi" :options="keyboardList" @choose="chooseKeys" />
            <SettingRow v-else :label="t('midi.title')" :note="t('midi.cannot')"><span class="dim">{{ t("midi.none") }}</span></SettingRow>
            <SettingRow :label="t('settings.listen')" :note="t('settings.listenNote')" :on="files.device.listen" @toggle="desk.device({ listen: $event })" />
            <SettingRow :label="t('settings.chordSound')" :note="t('settings.chordSoundNote')"><span class="da"><select id="chordSound" :value="files.device.chordSound" :aria-label="t('settings.chordSound')" @change="desk.device({ chordSound: ($event.target as HTMLSelectElement).value })"><optgroup v-for="g in PITCHED" :key="g.key" :label="t(`sounds.${g.key}`)"><option v-for="n in g.names" :key="n" :value="n">{{ soundLabel(n) }}</option></optgroup></select><IconButton small icon="listen" :label="t('plugins.listen')" @click="hear.device(files.device.chordSound, files.device.chordSound.split('.')[0])" /></span></SettingRow>
            <SettingRow :label="t('transport.metronome')" :on="files.device.click" @toggle="desk.device({ click: $event })" />
            <SettingRow :label="t('transport.countIn')" :on="files.device.countIn" @toggle="desk.device({ countIn: $event })" />
            <SettingRow :label="t('settings.volume')"><input type="range" min="0" max="1" step="0.05" :value="files.device.volume" :aria-label="t('settings.volume')" @change="desk.device({ volume: Number(($event.target as HTMLInputElement).value) })" /></SettingRow>
          </template>
          <div v-else-if="desk.settings === 'keys'" class="hk"><p class="all"><button type="button" @click="desk.settings = null; desk.help = 'keys'">{{ t("help.keys") }}</button></p><div v-for="g in KEYS" :key="g.group"><h3>{{ t(`keys.${g.group}`) }}</h3><p v-for="[k, what] in g.keys" :key="what"><kbd>{{ words(k) }}</kbd>{{ t(`keyDoes.${what}`) }}</p></div></div>
          <template v-else-if="desk.settings === 'sync'">
            <SettingRow :label="t('settings.kept')" :note="files.shelf.safe ? t('settings.keptNote', { n: files.shelf.songs.filter((s) => !s.gone).length }) : t('explorer.unsafe')"><button type="button" @click="used ? (used = '') : measure()">{{ used || t("settings.measure") }}</button></SettingRow>
            <h3>{{ t("sync.drive") }}</h3>
            <p v-if="!CLIENT" class="later">{{ t("sync.unready") }}</p>
            <template v-else>
              <p class="later">{{ t("sync.about", { folder: DRIVE_FOLDER }) }}</p>
              <SettingRow :label="files.sync.mode === 'off' ? t('syncMode.off') : t(`syncMode.${files.sync.mode}`)" :note="syncNote">
                <span class="da"><button v-if="files.sync.mode === 'off' || files.sync.mode === 'again'" id="connect" type="button" class="go" @click="connect()">{{ t(files.sync.mode === "off" ? "sync.connect" : "sync.again") }}</button><button v-else id="syncNow" type="button" :disabled="files.sync.mode === 'syncing'" @click="sync.run()">{{ t("sync.now") }}</button><button v-if="files.sync.mode !== 'off'" id="disconnect" type="button" @click="disconnect">{{ t("sync.leave") }}</button></span>
              </SettingRow>
              <SettingRow :label="t('sync.folder', { folder: DRIVE_FOLDER })" :note="t('sync.folderNote')"><button id="openFolder" type="button" :disabled="!canOpen()" @click="openDrive()">{{ t("sync.openFolderDo") }}</button></SettingRow>
              <SettingRow :label="t('sync.songs')" :note="t('sync.songsNote')" :on="files.device.syncSongs" @toggle="choose({ syncSongs: $event })" />
              <SettingRow :label="t('sync.plugins')" :note="t('sync.pluginsNote')" :on="files.device.syncPlugins" @toggle="choose({ syncPlugins: $event })" />
              <SettingRow :label="t('sync.servers')" :note="t('sync.serversNote')" :on="files.device.syncServers" @toggle="choose({ syncServers: $event })" />
              <SettingRow :label="t('sync.settings')" :note="t('sync.settingsNote')" :on="files.device.syncSettings" @toggle="choose({ syncSettings: $event })" />
            </template>
          </template>
          <LogView v-else-if="desk.settings === 'log'" />
          <LegalLinks v-else-if="desk.settings === 'app'" />
        </div>
      </div>
    </template>
  </dialog>
</template>
