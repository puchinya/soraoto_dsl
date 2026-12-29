<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { renderAgain } from "../core/page.ts";
import { useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { useNews } from "./news.ts";

/** The errors of a phone held upright, over the top of the screen that shows. Other screens have them in the row at the bottom. */
const { t } = useI18n(), desk = useDesk(), store = useSession(), { failed, textOf } = useNews();
/** They tell how the song goes on, and nothing about whether an error is over. */
const GOES_ON = ["status.playing", "status.voices", "status.paused", "status.finished"], MISTAKES = ["status.mistakes", "status.keepsLast"];
const last = ref<typeof store.state.status | null>(null), /** What the user has closed. */ closed = ref("");
watch([() => store.state.status, () => store.document], ([status, document], [before, open]) => {
  if (document !== open) { last.value = null; closed.value = ""; }
  if (status === before) return;
  if (status.tone === "error") { last.value = status; if (!MISTAKES.includes(status.key)) closed.value = ""; }
  else if (!GOES_ON.includes(status.key)) { last.value = null; closed.value = ""; }
}, { immediate: true, flush: "sync" });
const now = computed(() => {
  const s = last.value, mistakes = !!s && MISTAKES.includes(s.key);
  // What failed tells about itself, as long as it is so.
  if (s && s.key !== "status.voiceFailed" && (!mistakes || store.errors)) return { text: textOf(s), mistakes };
  if (failed.value) return { text: failed.value.why, failed: failed.value };
  return store.state.cannotPlay ? { text: t("problems.cannotPlay", { reason: store.state.cannotPlay }) } : null;
});
const close = () => { closed.value = now.value?.text ?? ""; };
function list() { close(); desk.problems = true; }
function show(channel: string) { close(); desk.show({ channel, tab: "sound" }); }
</script>

<template>
  <div class="banner-box" role="alert">
    <div v-if="now && now.text !== closed" id="banner" class="banner">
      <AppIcon name="error" /><p>{{ now.text }}</p><IconButton small icon="close" :label="t('menu.close')" @click="close" />
      <div v-if="now.mistakes || now.failed" class="does">
        <button v-if="now.mistakes" type="button" @click="list">{{ t("problems.see") }}</button>
        <button v-if="now.failed?.channel" type="button" @click="show(now.failed.channel)">{{ t("problems.track") }}</button>
        <button v-if="now.failed" type="button" @click="renderAgain()">{{ t("status.again") }}</button>
      </div>
    </div>
  </div>
</template>
