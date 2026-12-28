<script setup lang="ts">
import { type Component, computed } from "vue";
import { useI18n } from "vue-i18n";
import { type Tab, TABS, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AutomationPanel from "./AutomationPanel.vue";
import ChordPanel from "./ChordPanel.vue";
import ClipPanel from "./ClipPanel.vue";
import DrumGrid from "./DrumGrid.vue";
import HelpButton from "./HelpButton.vue";
import IconButton from "./IconButton.vue";
import PianoRoll from "./PianoRoll.vue";
import RoutePanel from "./RoutePanel.vue";
import SectionPanel from "./SectionPanel.vue";
import SoundPanel from "./SoundPanel.vue";
import TrackPanel from "./TrackPanel.vue";
import { useActions } from "./actions.ts";
import { useAudio } from "./audioActions.ts";

const emit = defineEmits<{ close: [] }>();
const { t } = useI18n(), desk = useDesk(), store = useSession(), actions = useActions(), audio = useAudio(), PANELS: Record<Exclude<Tab, "notes">, Component> = { clip: ClipPanel, sound: SoundPanel, route: RoutePanel, automation: AutomationPanel, track: TrackPanel, section: SectionPanel, chords: ChordPanel };
/** Notes, drums and singing have pages of their own. */
const files = useLibrary(), topic = computed(() => (desk.tab !== "notes" ? desk.tab : desk.laned.get(desk.channel) ? "drums" : files.device.singing ? "singing" : "notes"));
const laned = computed(() => desk.laned.get(desk.channel)), about = computed(() => { const track = desk.channel === "master" ? t("kinds.master") : desk.channel; return desk.tab === "section" || desk.tab === "chords" ? desk.section : ["notes", "clip", "automation"].includes(desk.tab) ? `${desk.section} › ${track}` : track; }), isTrack = computed(() => desk.tracks.includes(desk.channel));
function keys(e: KeyboardEvent) { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!by) return; e.preventDefault(); e.stopPropagation(); const i = (TABS.indexOf(desk.tab) + by + TABS.length) % TABS.length; desk.tab = TABS[i]; (e.currentTarget as HTMLElement).querySelectorAll("button")[i].focus(); }
</script>

<template>
  <section class="dock" :aria-label="t('tabs.label')">
    <div class="head"><div class="seg" role="tablist" @keydown="keys"><IconButton v-for="x in TABS" :key="x" :icon="x" :label="t(`tabs.${x}`)" role="tab" :aria-selected="desk.tab === x" :tabindex="desk.tab === x ? 0 : -1" :pressed="desk.tab === x" :data-tab="x" @click="desk.tab = x" /></div><b class="about" :style="{ '--c': desk.color(desk.channel) }">{{ t(`tabs.${desk.tab}`) }}</b><span class="dim">{{ about }}</span><HelpButton :of="topic" :name="t(`tabs.${desk.tab}`)" /><span class="sp" /><IconButton v-if="!desk.upright" id="dockClose" small icon="close" :label="t('areas.hideDock')" @click="emit('close')" /></div>
    <div v-if="!store.document" class="empty">{{ t("explorer.choose") }}</div>
    <template v-else-if="desk.tab === 'notes'">
      <div v-if="!isTrack" class="empty">{{ t("clip.noTrack") }}</div>
      <div v-else-if="audio.alone(desk.section, desk.channel)" class="empty"><p>{{ t("audio.alone", { section: desk.section, track: desk.channel }) }}</p><button type="button" class="go" @click="desk.tab = 'clip'">{{ t("audio.openClip") }}</button><template v-if="desk.song?.tracks.find((x) => x.name === desk.channel)?.channel"><button v-if="laned !== true" type="button" @click="audio.withNotes(desk.section, desk.channel, false)">{{ t("audio.withNotes") }}</button><button v-if="laned !== false" type="button" @click="audio.withNotes(desk.section, desk.channel, true)">{{ t("audio.withDrums") }}</button></template></div>
      <div v-else-if="laned === undefined && !desk.song?.tracks.find((x) => x.name === desk.channel)?.events.length" class="empty"><p>{{ t("clip.howTo", { section: desk.section, track: desk.channel }) }}</p><button type="button" class="go" @click="actions.newClip(desk.section, desk.channel, false)">{{ t("clip.asNotes") }}</button><button type="button" class="go" @click="actions.newClip(desk.section, desk.channel, true)">{{ t("clip.asDrums") }}</button><button type="button" @click="audio.choose({ section: desk.section, track: desk.channel })">{{ t("audio.add") }}</button><button type="button" @click="desk.tab = 'clip'">{{ t("clip.other") }}</button></div>
      <DrumGrid v-else-if="laned" /><PianoRoll v-else />
    </template>
    <component :is="PANELS[desk.tab]" v-else :key="desk.tab" />
  </section>
</template>
