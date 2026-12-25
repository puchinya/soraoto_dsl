<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Device, FIRST } from "../core/library.ts";
import { connect, disconnect, sync } from "../core/page.ts";
import { CLIENT } from "../core/sync/client.ts";
import { LANGUAGES, type Language, setLanguage } from "../i18n/index.ts";
import { VIEWS, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import LogView from "./LogView.vue";
import SettingRow from "./SettingRow.vue";
import { keysText } from "./actions.ts";
import type { Icon } from "./icons.ts";
import { KEYS } from "./shortcuts.ts";
import { ago } from "./words.ts";

const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), box = ref<HTMLDialogElement>(), used = ref("");
const PAGES: [page: string, icon: Icon][] = [["start", "settings"], ["display", "display"], ["editing", "editing"], ["audio", "sound"], ["keys", "keys"], ["sync", "sync"], ["log", "history"]];
const LENGTHS = ["1/1", "1/2", "1/4", "1/8", "1/16"];
watch(() => desk.settings, async (page) => { if (!page) { box.value?.close(); return; } await nextTick(); if (!box.value!.open) box.value!.showModal(); }, { flush: "post" });
const syncNote = computed(() => { const s = files.sync, n = s.pending.size; return [s.mode === "failed" ? t(`trouble.${s.trouble ?? "other"}`) : s.mode === "again" ? t("sync.againNote") : "", n && s.mode !== "off" ? t("sync.pending", { n }) : "", s.at && s.mode !== "off" ? t("sync.last", { when: ago(s.at) }) : ""].filter(Boolean).join(" · "); });
async function choose(change: Partial<Device>) { await desk.device(change); await sync.look(); void sync.run(); }
async function measure() { const e = await navigator.storage?.estimate?.().catch(() => null); used.value = e?.usage === undefined || e === null ? t("settings.unknown") : `${(e.usage / 1e6).toFixed(1)} MB`; }
const words = (keys: string) => keysText(keys).split("+").map((k) => ({ Space: t("keys.space"), Drag: t("keys.drag"), Click: t("keys.press"), "Double-click": t("keys.double") })[k] ?? k).join(" + ");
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
            <SettingRow :label="t('settings.names')" :note="t('settings.namesNote')" :on="files.settings.names" @toggle="desk.setting({ names: $event })" />
            <SettingRow :label="t('settings.follow')" :on="files.settings.follow" @toggle="desk.setting({ follow: $event })" />
            <SettingRow :label="t('notes.scale')" :on="files.settings.scale" @toggle="desk.setting({ scale: $event })" />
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
            <SettingRow :label="t('settings.listen')" :note="t('settings.listenNote')" :on="files.device.listen" @toggle="desk.device({ listen: $event })" />
            <SettingRow :label="t('transport.metronome')" :on="files.device.click" @toggle="desk.device({ click: $event })" />
            <SettingRow :label="t('transport.countIn')" :on="files.device.countIn" @toggle="desk.device({ countIn: $event })" />
            <SettingRow :label="t('settings.volume')"><input type="range" min="0" max="1" step="0.05" :value="files.device.volume" :aria-label="t('settings.volume')" @change="desk.device({ volume: Number(($event.target as HTMLInputElement).value) })" /></SettingRow>
          </template>
          <div v-else-if="desk.settings === 'keys'" class="hk"><div v-for="g in KEYS" :key="g.group"><h3>{{ t(`keys.${g.group}`) }}</h3><p v-for="[k, what] in g.keys" :key="what"><kbd>{{ words(k) }}</kbd>{{ t(`keyDoes.${what}`) }}</p></div></div>
          <template v-else-if="desk.settings === 'sync'">
            <SettingRow :label="t('settings.kept')" :note="files.shelf.safe ? t('settings.keptNote', { n: files.shelf.songs.filter((s) => !s.gone).length }) : t('explorer.unsafe')"><button type="button" @click="used ? (used = '') : measure()">{{ used || t("settings.measure") }}</button></SettingRow>
            <h3>{{ t("sync.drive") }}</h3>
            <p v-if="!CLIENT" class="later">{{ t("sync.unready") }}</p>
            <template v-else>
              <p class="later">{{ t("sync.about") }}</p>
              <SettingRow :label="files.sync.mode === 'off' ? t('syncMode.off') : t(`syncMode.${files.sync.mode}`)" :note="syncNote">
                <span class="da"><button v-if="files.sync.mode === 'off' || files.sync.mode === 'again'" id="connect" type="button" class="go" @click="connect">{{ t(files.sync.mode === "off" ? "sync.connect" : "sync.again") }}</button><button v-else id="syncNow" type="button" :disabled="files.sync.mode === 'syncing'" @click="sync.run()">{{ t("sync.now") }}</button><button v-if="files.sync.mode !== 'off'" id="disconnect" type="button" @click="disconnect">{{ t("sync.leave") }}</button></span>
              </SettingRow>
              <SettingRow :label="t('sync.songs')" :note="t('sync.songsNote')" :on="files.device.syncSongs" @toggle="choose({ syncSongs: $event })" />
              <SettingRow :label="t('sync.sounds')" :note="t('sync.newer')" :on="files.device.syncSounds" @toggle="choose({ syncSounds: $event })" />
              <SettingRow :label="t('sync.settings')" :note="t('sync.settingsNote')" :on="files.device.syncSettings" @toggle="choose({ syncSettings: $event })" />
            </template>
          </template>
          <LogView v-else-if="desk.settings === 'log'" />
        </div>
      </div>
    </template>
  </dialog>
</template>
