<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { connect, renderAgain } from "../core/page.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import OfferButton from "./OfferButton.vue";
import { refused, transfers } from "./choose.ts";
import { useNews } from "./news.ts";

/** What the user should do something about, over the top of the screen that shows: an error, and a sync that has to be connected again. */
const { source } = defineProps<{ /** Whether the source shows, which marks the mistakes itself. */ source: boolean }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), { say, failed, textOf, offerFor } = useNews();
/** They tell how the song goes on, and nothing about whether an error is over. */
const GOES_ON = ["status.playing", "status.voices", "status.paused", "status.finished"], MISTAKES = ["status.mistakes", "status.keepsLast"];
const last = ref<typeof store.state.status | null>(null), /** The mistakes came because of Play, not of writing. */ asked = ref(false), /** What the user has closed. */ closed = ref("");
watch([() => store.state.status, () => store.document], ([status, document], [before, open]) => {
  if (document !== open) { last.value = null; closed.value = ""; }
  if (status === before) return;
  asked.value = before?.key === "status.preparing";
  if (status.tone === "error") { last.value = status; if (!MISTAKES.includes(status.key)) closed.value = ""; }
  else if (!GOES_ON.includes(status.key)) { last.value = null; closed.value = ""; }
}, { immediate: true, flush: "sync" });
const now = computed(() => {
  const s = last.value, mistakes = !!s && MISTAKES.includes(s.key);
  // What failed tells about itself, as long as it is so.
  if (s && s.key !== "status.voiceFailed" && (!mistakes || (store.errors && (!source || asked.value)))) return { text: textOf(s), mistakes };
  if (failed.value) return { text: failed.value.why, failed: failed.value };
  return store.state.cannotPlay ? { text: t("problems.cannotPlay", { reason: store.state.cannotPlay }) } : null;
});
/** Each plugin that the song lacks and that can be had here, once. */
const offers = computed(() => (now.value?.mistakes ? [...new Set(store.state.diagnostics.map((d) => offerFor(d.message)).filter((o) => o !== undefined))] : []));
const close = () => { closed.value = now.value?.text ?? ""; };
function list() { close(); desk.problems = true; }
function show(channel: string) { close(); desk.show({ channel, tab: "sound" }); }

/** It comes back only after the sync was connected in between. */
const later = ref(false), signedOut = computed(() => files.sync.mode === "again");
watch(() => files.sync.mode, (mode) => { if (mode !== "again" && mode !== "offline") later.value = false; });
</script>

<template>
  <div class="banners">
    <div role="alert">
      <div v-if="now && now.text !== closed" id="banner" class="banner">
        <AppIcon name="error" /><p>{{ now.text }}</p><IconButton small icon="close" :label="t('menu.close')" @click="close" />
        <div v-if="now.mistakes || now.failed" class="does">
          <OfferButton v-for="o in offers" :key="o.id" :offer="o" />
          <button v-if="now.mistakes" type="button" @click="list">{{ t("problems.see") }}</button>
          <button v-if="now.failed?.channel" id="openFailed" type="button" @click="show(now.failed.channel)">{{ t("problems.track") }}</button>
          <button v-if="now.failed" id="renderAgain" type="button" :title="store.state.rendering?.failed.map((f) => `${f.plugin}: ${say(f.reason)}`).join('\n')" @click="renderAgain()">{{ t("status.again") }}</button>
        </div>
      </div>
    </div>
    <div role="status">
      <div v-for="x in transfers" :key="x.id" class="banner calm" data-transfer>
        <AppIcon name="cloud" /><p>{{ x.text }} · {{ Math.floor(x.share * 100) }}%</p><button type="button" @click="x.stop()">{{ t("pick.stop") }}</button>
      </div>
      <div v-if="refused.length" id="refused" class="banner">
        <AppIcon name="error" /><p><template v-for="(x, i) in refused" :key="i"><br v-if="i" />{{ x }}</template></p><IconButton small icon="close" :label="t('menu.close')" @click="refused = []" />
      </div>
      <div v-if="signedOut && !later && !desk.welcome" id="syncBanner" class="banner calm">
        <AppIcon name="cloud" /><p>{{ t("sync.drive") }}: {{ t("syncMode.again") }}<small>{{ t("sync.againNote") }}</small></p><IconButton small icon="close" :label="t('menu.close')" @click="later = true" />
        <div class="does"><button type="button" @click="connect()">{{ t("sync.again") }}</button></div>
      </div>
    </div>
  </div>
</template>
