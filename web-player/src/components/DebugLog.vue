<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";

const { t } = useI18n(), { log } = session, text = ref(""), last = ref(""), box = ref<HTMLElement>();
function show() {
  text.value = log.lines.join("\n");
  last.value = log.last;
  requestAnimationFrame(() => { if (box.value) box.value.scrollTop = box.value.scrollHeight; });
}
async function copy() {
  try { await navigator.clipboard.writeText(log.lines.join("\n")); log.add("debug.copy", { lines: log.lines.length }); }
  catch (e) { log.add("debug.copy.error", { message: String(e) }); }
}
let silence = () => {};
onMounted(() => { show(); silence = log.listen(show); });
onUnmounted(() => silence());
</script>

<template>
  <section class="debug-panel" :aria-label="t('tools.log')">
    <div class="debug-toolbar">
      <strong>{{ t("tools.log") }}</strong><span id="debugSummary">{{ last }}</span><span class="spacer" />
      <button id="debugClearBtn" @click="log.clear()">{{ t("log.clear") }}</button>
      <button id="debugCopyBtn" @click="copy">{{ t("log.copy") }}</button>
    </div>
    <pre id="debugLog" ref="box" class="debug-log">{{ text }}</pre>
  </section>
</template>
