<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { moduleOf } from "../core/song.ts";
import { connect, session, studio } from "../core/page.ts";
import { CLIENT } from "../core/sync/client.ts";
import { inJapanese } from "../i18n/problems.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import LoudnessMeter from "./LoudnessMeter.vue";

const emit = defineEmits<{ go: [from: number, to: number] }>();
const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession();
const say = (message: string) => (locale.value === "ja" ? inJapanese(message) : message);
const list = computed(() => store.state.diagnostics.toSorted((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1))), warnings = computed(() => list.value.length - store.errors);
const values = computed(() => { const v = store.state.status.values ?? {}; return "detail" in v ? { ...v, detail: say(String(v.detail)) } : v; });
async function go(d: (typeof list.value)[number]) {
  const name = moduleOf(d.file);
  if (name) { const row = files.shelf.modules.find((m) => m.name === name && !m.gone); if (row) await studio.openModule(row.id); desk.front = "module"; } else desk.front = "song";
  if (!files.device.source) await desk.device({ source: true });
  desk.narrow = "source";
  emit("go", d.from, d.to);
}
</script>

<template>
  <footer class="bottom">
    <div v-if="desk.problems && (list.length || store.state.failure)" id="problems" class="problems">
      <div class="head"><b>{{ t("problems.title") }}</b><span class="dim">{{ t("problems.hint") }}</span><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="desk.problems = false" /></div>
      <div class="lines"><p v-if="store.state.failure" class="error">{{ store.state.failure }}</p><button v-for="(d, i) in list" :key="i" type="button" :class="d.severity" @click="go(d)"><small>{{ moduleOf(d.file) ?? "" }} {{ t("problems.line", { line: d.line }) }}</small><span>{{ say(d.message) }}</span></button></div>
    </div>
    <button id="problemsBtn" type="button" class="count" :class="store.errors ? 'error' : warnings ? 'warning' : ''" :disabled="!list.length && !store.state.failure" :aria-expanded="desk.problems" aria-controls="problems" @click="desk.problems = !desk.problems">
      <template v-if="store.errors"><AppIcon name="error" />{{ t("problems.errors", { n: store.errors }) }}</template><template v-if="warnings"><AppIcon name="warning" />{{ t("problems.warnings", { n: warnings }) }}</template><template v-if="!list.length"><AppIcon name="check" />{{ t("problems.none") }}</template>
    </button>
    <span id="status" aria-live="polite" :class="store.state.status.tone" :data-status="store.state.status.key">{{ store.state.cannotPlay ? t("problems.cannotPlay", { reason: store.state.cannotPlay }) : t(store.state.status.key, values) }}</span>
    <button v-if="store.state.rendering?.failed.length" id="renderAgain" type="button" class="count error" :title="store.state.rendering.failed.map((f) => `${f.plugin}: ${say(f.reason)}`).join('\n')" @click="session.renderAgain()"><AppIcon name="error" />{{ t("status.again") }}</button>
    <span v-else-if="store.state.rendering" id="rendering" class="dim" :data-late="store.state.rendering.late">{{ t("status.making", { ready: store.state.rendering.ready, total: store.state.rendering.total }) }}</span>
    <LoudnessMeter class="wide" />
    <button v-if="CLIENT" id="driveState" type="button" class="drive" :data-sync="files.sync.mode" :title="t(files.sync.mode === 'again' ? 'sync.again' : 'sync.open')" @click="files.sync.mode === 'again' ? connect() : (desk.settings = 'sync')"><AppIcon name="cloud" /><span><span class="wide">{{ t("sync.drive") }}: </span>{{ t(`syncMode.${files.sync.mode}`) }}</span></button>
    <span id="saved" class="dim wide" :data-saved="files.open.saved">{{ files.open.song ? t(files.shelf.safe ? `saved.${files.open.saved}` : "saved.unsafe") : "" }}</span>
  </footer>
</template>
