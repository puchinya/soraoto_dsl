<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { moduleOf } from "../core/song.ts";
import { connect, renderAgain, server, studio } from "../core/page.ts";
import { CLIENT } from "../core/sync/client.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useServer } from "../stores/server.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { fixOf } from "./about.ts";
import LoudnessMeter from "./LoudnessMeter.vue";
import { useNews } from "./news.ts";

const emit = defineEmits<{ go: [from: number, to: number] }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), it = useServer(), { say, failed, textOf } = useNews();
const list = computed(() => store.state.diagnostics.toSorted((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1))), warnings = computed(() => list.value.length - store.errors);
/** A phone held upright has the errors in its banner, and here only while their list is open. */
const errors = computed(() => (desk.upright && !desk.problems ? 0 : store.errors));
const text = computed(() => { const { cannotPlay, status } = store.state; if (desk.upright && (cannotPlay || status.tone === "error")) return ""; return cannotPlay ? t("problems.cannotPlay", { reason: cannotPlay }) : textOf(status); });
/** What the buttons and the display show as well. */
const ROUTINE = ["status.ready", "status.preparing", "status.playing", "status.paused", "status.finished", "status.undone", "status.redone"];
/** News that is no mistake has been read after a while. */
const read = ref(false);
let later = 0;
watch(() => store.state.status, (s) => { clearTimeout(later); read.value = false; if (s.tone !== "error") later = window.setTimeout(() => { read.value = true; }, 6000); }, { immediate: true });
onUnmounted(() => clearTimeout(later));
/** A phone held upright has the row only when there is something to tell. What it says is still read aloud. */
const quiet = computed(() => desk.upright && !warnings.value && !(desk.problems && (list.value.length || store.state.failure)) && (!store.state.rendering || !!failed.value) && (read.value || store.state.status.tone === "error" || ROUTINE.includes(store.state.status.key)) && files.sync.mode !== "again" && !(it.shown && it.state.mode === "lost"));
async function go(d: (typeof list.value)[number]) {
  const name = moduleOf(d.file);
  if (name) { const row = files.shelf.modules.find((m) => m.name === name && !m.gone); if (row) await studio.openModule(row.id); desk.front = "module"; } else desk.front = "song";
  if (!files.device.source) await desk.device({ source: true });
  desk.narrow = "source";
  emit("go", d.from, d.to);
}
</script>

<template>
  <footer class="bottom" :class="{ quiet }">
    <div v-if="desk.problems && (list.length || store.state.failure)" id="problems" class="problems">
      <div class="head"><b>{{ t("problems.title") }}</b><span class="dim">{{ t("problems.hint") }}</span><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="desk.problems = false" /></div>
      <div class="lines"><p v-if="store.state.failure" class="error">{{ store.state.failure }}</p><div v-for="(d, i) in list" :key="i" class="one"><button type="button" :class="d.severity" @click="go(d)"><small>{{ moduleOf(d.file) ?? "" }} {{ t("problems.line", { line: d.line }) }}</small><span>{{ say(d.message) }}</span></button><button v-if="fixOf(d.message)" type="button" class="fix" :aria-label="`${t('help.fix')}: ${say(d.message)}`" :data-fix="fixOf(d.message)" @click="desk.showHelp(fixOf(d.message)!)">{{ t("help.fix") }}</button></div></div>
    </div>
    <button v-if="!quiet" id="problemsBtn" type="button" class="count" :class="errors ? 'error' : warnings ? 'warning' : ''" :disabled="!list.length && !store.state.failure" :aria-expanded="desk.problems" aria-controls="problems" @click="desk.problems = !desk.problems">
      <template v-if="errors"><AppIcon name="error" />{{ t("problems.errors", { n: errors }) }}</template><template v-if="warnings"><AppIcon name="warning" />{{ t("problems.warnings", { n: warnings }) }}</template><template v-if="!list.length"><AppIcon name="check" />{{ t("problems.none") }}</template>
    </button>
    <span id="status" aria-live="polite" :class="store.state.status.tone" :data-status="store.state.status.key">{{ text }}</span>
    <button v-if="failed && !desk.upright" id="failed" type="button" class="count error" :title="failed.why" :disabled="!failed.channel" @click="desk.show({ channel: failed.channel, tab: 'sound' })"><AppIcon name="error" /><span>{{ failed.why }}</span></button>
    <button v-if="store.state.rendering?.failed.length && !desk.upright" id="renderAgain" type="button" class="count error" :title="store.state.rendering.failed.map((f) => `${f.plugin}: ${say(f.reason)}`).join('\n')" @click="renderAgain()">{{ t("status.again") }}</button>
    <span v-else-if="store.state.rendering && !failed" id="rendering" class="dim" :data-late="store.state.rendering.late">{{ t("status.making", { ready: store.state.rendering.ready, total: store.state.rendering.total }) }}{{ store.state.rendering.left ? ` · ${t("status.left", { n: store.state.rendering.left })}` : "" }}</span>
    <LoudnessMeter class="wide" />
    <button v-if="it.shown && !quiet" id="serverState" type="button" class="drive" :data-server="it.state.mode" :title="t(it.state.mode === 'lost' ? 'server.again' : 'server.settings')" @click="it.state.mode === 'lost' ? server.connect() : (it.open = true)"><i class="dot" :class="it.tone" /><AppIcon name="server" /><span class="wide">{{ t(`server.${it.state.mode}`) }}</span></button>
    <button v-if="CLIENT && !quiet" id="driveState" type="button" class="drive" :data-sync="files.sync.mode" :title="t(files.sync.mode === 'again' ? 'sync.again' : 'sync.open')" @click="files.sync.mode === 'again' ? connect() : (desk.settings = 'sync')"><AppIcon name="cloud" /><span><span class="wide">{{ t("sync.drive") }}: </span>{{ t(`syncMode.${files.sync.mode}`) }}</span></button>
    <span id="saved" class="dim wide" :data-saved="files.open.saved">{{ files.open.song ? t(files.shelf.safe ? `saved.${files.open.saved}` : "saved.unsafe") : "" }}</span>
  </footer>
</template>
