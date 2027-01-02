<script setup lang="ts">
import { type Component, computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Tab, TABS, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import AutomationPanel from "./AutomationPanel.vue";
import ChordPanel from "./ChordPanel.vue";
import ClipPanel from "./ClipPanel.vue";
import DrumGrid from "./DrumGrid.vue";
import AudioRoll from "./AudioRoll.vue";
import TakeRoll from "./TakeRoll.vue";
import HelpButton from "./HelpButton.vue";
import RecordPanel from "./RecordPanel.vue";
import IconButton from "./IconButton.vue";
import PianoRoll from "./PianoRoll.vue";
import RoutePanel from "./RoutePanel.vue";
import SectionPanel from "./SectionPanel.vue";
import SoundPanel from "./SoundPanel.vue";
import TrackPanel from "./TrackPanel.vue";
import { useActions } from "./actions.ts";
import { useAudio } from "./audioActions.ts";
import { clipsOf } from "../edit/audio.ts";
import { takesOf } from "../edit/takes.ts";

/** The editors that belong to a track as a whole offer its menu. */
const WHOLE: readonly Tab[] = ["sound", "route", "track"];
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n(), desk = useDesk(), store = useSession(), actions = useActions(), audio = useAudio(), PANELS: Record<Exclude<Tab, "notes">, Component> = { clip: ClipPanel, sound: SoundPanel, route: RoutePanel, automation: AutomationPanel, track: TrackPanel, section: SectionPanel, chords: ChordPanel, record: RecordPanel }, tabs = computed(() => TABS.filter((x) => x !== "record" || desk.linear.has(desk.channel)));
/** Notes, drums and singing have pages of their own. */
const files = useLibrary(), topic = computed(() => (desk.tab !== "notes" ? desk.tab : desk.quiet.has(desk.channel) ? "audio" : desk.laned.get(desk.channel) ? "drums" : files.device.singing ? "singing" : "notes"));
/** The first editor is that of what the track plays. */
const wordOf = (x: Tab) => (x === "notes" && desk.quiet.has(desk.channel) ? t("audio.title") : t(`tabs.${x}`));
const laned = computed(() => desk.laned.get(desk.channel)), about = computed(() => { const track = desk.channel === "master" ? t("kinds.master") : desk.channel; return desk.tab === "section" || desk.tab === "chords" ? desk.section : ["notes", "clip", "record"].includes(desk.tab) && desk.linear.has(desk.channel) ? `${t("linear.song")} › ${track}` : ["notes", "clip", "automation"].includes(desk.tab) ? `${desk.section} › ${track}` : track; }), isTrack = computed(() => desk.tracks.includes(desk.channel));
/** A part may have takes and clips beside them. Then the reader chooses which of them to edit. */
const takes = computed(() => desk.quiet.has(desk.channel) && !!takesOf(desk.file, desk.where())), both = computed(() => takes.value && clipsOf(desk.file, desk.where()).length > 0), clips = ref(false);
/** What is edited, for the line above the tools of a phone held upright: its name, and the section that it is in. */
const named = computed(() => { const track = desk.channel === "master" ? t("kinds.master") : desk.channel; return desk.tab === "section" || desk.tab === "chords" ? { name: desk.section } : { name: track, place: ["notes", "clip", "record"].includes(desk.tab) && desk.linear.has(desk.channel) ? t("linear.song") : ["notes", "clip", "automation"].includes(desk.tab) ? desk.section : undefined }; });

// The tools of an editor are one line that scrolls. On a small screen the line says that it goes on, and can show everything.
const box = ref<HTMLElement>(), /** The line does not fit. */ long = ref(false), spread = ref(false), before = ref(false), after = ref(false);
let line: HTMLElement | null = null;
function edges() { const open = !line || !long.value || spread.value; before.value = !open && line!.scrollLeft > 2; after.value = !open && line!.scrollLeft + line!.clientWidth < line!.scrollWidth - 2; }
function measure() {
  const dock = box.value;
  if (!dock || !line || !desk.tight) { long.value = spread.value = false; edges(); return; }
  // Only one line tells how long it is.
  const was = dock.classList.contains("spread"), at = line.scrollLeft;
  dock.classList.remove("spread"); long.value = line.scrollWidth > line.clientWidth + 1; if (was) dock.classList.add("spread"); else line.scrollLeft = at;
  if (!long.value) spread.value = false;
  edges();
}
const sizes = new ResizeObserver(measure), inside = new MutationObserver(measure), lines = new MutationObserver(find);
function find() {
  const now = box.value?.querySelector<HTMLElement>(":scope > .tools") ?? null;
  if (now === line) return;
  sizes.disconnect(); inside.disconnect(); line = now;
  if (line) { sizes.observe(line); inside.observe(line, { childList: true, subtree: true, characterData: true }); }
  measure();
}
onMounted(() => { lines.observe(box.value!, { childList: true }); find(); });
onBeforeUnmount(() => { lines.disconnect(); sizes.disconnect(); inside.disconnect(); });
watch(() => desk.tight, measure, { flush: "post" });
function unfold() { spread.value = !spread.value; void nextTick(edges); }
function keys(e: KeyboardEvent) { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!by) return; e.preventDefault(); e.stopPropagation(); const i = (tabs.value.indexOf(desk.tab) + by + tabs.value.length) % tabs.value.length; desk.tab = tabs.value[i]; (e.currentTarget as HTMLElement).querySelectorAll("button")[i].focus(); }
</script>

<template>
  <section ref="box" class="dock" :class="{ spread, 'goes-before': before, 'goes-on': after }" :aria-label="t('tabs.label')" @scroll.capture="$event.target === line && edges()">
    <div v-if="desk.upright && store.document" class="dock-name" :style="{ '--c': desk.tab === 'section' || desk.tab === 'chords' ? desk.PLAIN : desk.color(desk.channel) }"><b>{{ named.name }}</b><span v-if="named.place">{{ named.place }}</span><button v-if="long" id="allTools" type="button" class="all-tools" :aria-expanded="spread" @click="unfold"><AppIcon name="fold" />{{ t(spread ? "areas.lessTools" : "areas.allTools") }}</button></div>
    <div class="head"><div class="seg" role="tablist" @keydown="keys"><IconButton v-for="x in tabs" :key="x" :icon="x === 'record' ? 'mic' : x" :label="wordOf(x)" role="tab" :aria-selected="desk.tab === x" :tabindex="desk.tab === x ? 0 : -1" :pressed="desk.tab === x" :data-tab="x" @click="desk.tab = x" /></div><template v-if="!desk.upright"><b class="about" :style="{ '--c': desk.color(desk.channel) }">{{ wordOf(desk.tab) }}</b><span class="dim">{{ about }}</span></template><div v-if="desk.tab === 'notes' && both" class="seg pair" role="group" :aria-label="t('takes.pair')"><button v-for="x in [false, true]" :key="String(x)" type="button" :aria-pressed="clips === x" @click="clips = x">{{ t(x ? "takes.clips" : "takes.title") }}</button></div><HelpButton :of="topic" :name="wordOf(desk.tab)" /><IconButton v-if="WHOLE.includes(desk.tab) && desk.channels.some((c) => c.name === desk.channel)" id="trackMore" small icon="dots" :label="t('menu.of', { name: desk.channel === 'master' ? t('kinds.master') : desk.channel })" aria-haspopup="menu" @click="actions.channelMenu(desk.channel, $event.currentTarget as HTMLElement)" /><span class="sp" /><button v-if="long && !desk.upright" id="allTools" type="button" class="all-tools" :aria-expanded="spread" @click="unfold"><AppIcon name="fold" />{{ t(spread ? "areas.lessTools" : "areas.allTools") }}</button><IconButton v-if="!desk.upright" id="dockClose" small icon="close" :label="t('areas.hideDock')" @click="emit('close')" /></div>
    <div v-if="!store.document" class="empty">{{ t("explorer.choose") }}</div>
    <template v-else-if="desk.tab === 'notes'">
      <div v-if="!isTrack" class="empty">{{ t("clip.noTrack") }}</div>
      <TakeRoll v-else-if="takes && !(both && clips)" /><AudioRoll v-else-if="desk.quiet.has(desk.channel)" />
      <div v-else-if="laned === undefined && !desk.song?.tracks.find((x) => x.name === desk.channel)?.events.length" class="empty"><p>{{ t("clip.howTo", { section: desk.section, track: desk.channel }) }}</p><button type="button" class="go" @click="actions.newClip(desk.section, desk.channel, false)">{{ t("clip.asNotes") }}</button><button v-if="actions.canAccompany(desk.section, desk.channel)" type="button" class="go" @click="desk.accompany = { section: desk.section, track: desk.channel }">{{ t("clip.accompany") }}</button><button type="button" class="go" @click="actions.newClip(desk.section, desk.channel, true)">{{ t("clip.asDrums") }}</button><button type="button" @click="audio.choose(desk.where())">{{ t("audio.add") }}</button><button type="button" @click="desk.tab = 'clip'">{{ t("clip.other") }}</button></div>
      <DrumGrid v-else-if="laned" /><PianoRoll v-else />
    </template>
    <component :is="PANELS[desk.tab]" v-else :key="desk.tab" />
  </section>
</template>
