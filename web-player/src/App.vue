<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { midi, recorder, session } from "./core/page.ts";
import AgentQuestion from "./components/AgentQuestion.vue";
import AskDialog from "./components/AskDialog.vue";
import LyricsStrip from "./components/LyricsStrip.vue";
import LyricsView from "./components/LyricsView.vue";
import LeftDialog from "./components/LeftDialog.vue";
import DefinitionsView from "./components/DefinitionsView.vue";
import DockPane from "./components/DockPane.vue";
import ExplorerPane from "./components/ExplorerPane.vue";
import GridView from "./components/GridView.vue";
import HelpPane from "./components/HelpPane.vue";
import HistoryDialog from "./components/HistoryDialog.vue";
import MenuPopup from "./components/MenuPopup.vue";
import MixerView from "./components/MixerView.vue";
import NewsBanner from "./components/NewsBanner.vue";
import OrderBar from "./components/OrderBar.vue";
import PluginBrowser from "./components/PluginBrowser.vue";
import ServerDialog from "./components/ServerDialog.vue";
import ScreenTabs from "./components/ScreenTabs.vue";
import SettingsDialog from "./components/SettingsDialog.vue";
import ExportDialog from "./components/ExportDialog.vue";
import SongSettings from "./components/SongSettings.vue";
import SourcePane from "./components/SourcePane.vue";
import SplitBar from "./components/SplitBar.vue";
import StatusBar from "./components/StatusBar.vue";
import TopBar from "./components/TopBar.vue";
import TimelineView from "./components/TimelineView.vue";
import WelcomeScreen from "./components/WelcomeScreen.vue";
import { hear } from "./components/listen.ts";
import { hands } from "./components/origin.ts";
import { useActions } from "./components/actions.ts";
import { useShortcuts } from "./components/shortcuts.ts";
import { useDesk } from "./stores/desk.ts";
import { useLibrary } from "./stores/library.ts";
import { useSession } from "./stores/session.ts";

const { t } = useI18n(), store = useSession(), desk = useDesk(), files = useLibrary(), state = computed(() => store.state), keys = useShortcuts(), actions = useActions();
/** Files from outside that no part of the screen has taken. */
const dropped = (e: DragEvent) => { if (e.defaultPrevented || !e.dataTransfer?.files.length) return; e.preventDefault(); void actions.takeFiles([...e.dataTransfer.files]); }, hovering = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
const work = ref<HTMLElement>(), source = ref<InstanceType<typeof SourcePane>>(), VIEWS = { sections: GridView, mixer: MixerView, definitions: DefinitionsView, song: SongSettings };
/** A narrow screen shows one area at a time. */
const media = matchMedia("(max-width:900px)"), small = ref(media.matches), measured = () => { small.value = media.matches; }, showSource = computed(() => (small.value ? desk.narrow === "source" : files.device.source)), showWork = computed(() => !small.value || desk.narrow === "work"), showPlugins = computed(() => (small.value ? desk.narrow === "plugins" : desk.plugins));
watch(() => desk.plugins, (on) => { if (small.value && on !== (desk.narrow === "plugins")) desk.narrow = on ? "plugins" : "work"; });
watch([() => desk.narrow, small], () => { if (small.value) desk.plugins = desk.narrow === "plugins"; });
/** The same buttons at the same places: a wide screen opens the area beside the others, a narrow one in place of them. */
function toggle(area: "source" | "plugins") {
  if (small.value) { if (area === "plugins" && desk.narrow !== area) desk.browse(""); else desk.narrow = desk.narrow === area ? "work" : area; }
  else if (area === "plugins") { if (desk.plugins) desk.plugins = false; else desk.browse(""); }
  else void desk.device({ source: !files.device.source });
}
const covered = computed(() => desk.dock && desk.tight);
/** The line of the words under every screen. A phone has no room for it. */
const words = computed(() => files.device.words && !desk.tight && !desk.lyrics && desk.singers.length > 0);
function closeDock() { desk.dock = false; void nextTick(() => document.getElementById("dockBtn")?.focus()); }
watch(small, (now) => { if (now && files.device.explorer) void desk.device({ explorer: false }); }, { immediate: true });
// The borders. Only the end of a move is kept.
const top = ref<number | null>(null), code = ref<number | null>(null), between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), height = computed(() => top.value ?? files.device.top), width = computed(() => code.value ?? files.device.code);
function moveTop(e: PointerEvent) { const r = work.value!.getBoundingClientRect(); top.value = between(((e.clientY - r.top - 48) / (r.height - 48)) * 100, 12, 85); }
function moveCode(e: PointerEvent) { const r = work.value!.getBoundingClientRect(), left = work.value!.parentElement!.getBoundingClientRect().left; code.value = between(e.clientX - left, 200, Math.max(200, r.right - left - 320)); }
function keep() { void desk.device({ top: Math.round(height.value * 10) / 10, code: Math.round(width.value) }); top.value = code.value = null; }
let silence = () => {};
onMounted(() => { addEventListener("keydown", keys); media.addEventListener("change", measured); silence = watch(() => files.device, (d) => { session.aids = { click: d.click, countIn: d.countIn, volume: d.volume, buffer: d.buffer }; void session.setOutput({ sink: d.sink, latency: d.latency, limit: d.limit }).then(() => recorder.renew()); midi.choose(d.midi); }, { immediate: true }); midi.listen((pitch, strength) => { if (hands.now) hands.now.play(pitch, strength); else if (strength) hear.pitch(desk.channel, pitch); }); if (files.device.midi) void midi.open(true).catch(() => {}); });
onUnmounted(() => { removeEventListener("keydown", keys); media.removeEventListener("change", measured); silence(); });
</script>

<template>
  <div id="appRoot" class="app" :class="{ upright: desk.upright, side: files.device.explorer, helped: desk.help !== null, worded: words }" :inert="small && desk.help !== null" :aria-busy="store.busy" :data-mode="state.mode" :data-tail="state.tail" @dragover="hovering" @drop="dropped">
    <ExplorerPane v-if="files.device.explorer" :inert="desk.only" /><div v-if="files.device.explorer" class="shade" @click="desk.device({ explorer: false })" />
    <TopBar :inert="desk.only" :source="showSource" :plugins="showPlugins" @toggle="toggle" />
    <main :style="{ '--code': `${width}px`, '--top': `calc((100% - 48px) * ${height / 100})`, '--part': height / 100 }" :class="{ code: showSource && !small, browser: showPlugins && !small }">
      <div v-if="showSource" class="source-box" :inert="desk.only"><SourcePane ref="source" /><SplitBar v-if="!small" upright :label="t('areas.sourceWidth')" :value="width" @move="moveCode" @step="code = between(width + $event * 20, 200, 1200)" @end="keep" @reset="desk.device({ code: 380 })" /></div>
      <section v-show="showWork" ref="work" class="work" :class="{ alone: !desk.dock, over: covered }">
        <OrderBar :inert="covered || desk.only" />
        <LyricsView v-if="desk.lyrics" :inert="covered" />
        <component v-else :is="desk.view === 'sections' && files.device.arrange === 'timeline' ? TimelineView : VIEWS[desk.view]" :inert="covered" />
        <SplitBar v-if="desk.dock && !desk.tight" class="between" :label="t('areas.height')" :value="height" @move="moveTop" @step="top = between(height + $event * 3, 12, 85)" @end="keep" @reset="desk.device({ top: 46 })" />
        <DockPane v-if="desk.dock" :inert="desk.only" @close="closeDock" />
      </section>
      <PluginBrowser v-if="showPlugins" :inert="desk.only" />
    </main>
    <NewsBanner :source="showSource" />
    <AgentQuestion />
    <LyricsStrip v-if="words" />
    <StatusBar :inert="desk.only" @go="(from, to) => source?.go(from, to)" />
    <ScreenTabs v-if="desk.upright" :inert="desk.only" />
    <WelcomeScreen v-if="desk.welcome" />
    <div v-if="store.busy" id="busyOverlay" class="busy" role="status"><div><span class="spinner" />{{ t(state.doing.key, state.doing.values ?? {}) }}</div></div>
    <SettingsDialog /><ServerDialog /><HistoryDialog /><ExportDialog /><LeftDialog /><AskDialog /><MenuPopup />
  </div>
  <HelpPane v-if="desk.help !== null" />
</template>
