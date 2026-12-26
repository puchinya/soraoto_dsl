<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";

const { t } = useI18n(), { log } = session, text = ref(""), last = ref(""), box = ref<HTMLElement>();
function show() { text.value = log.lines.join("\n"); last.value = log.last; requestAnimationFrame(() => { if (box.value) box.value.scrollTop = box.value.scrollHeight; }); }
async function copy() {
  try { await navigator.clipboard.writeText(log.lines.join("\n")); log.add("debug.copy", { lines: log.lines.length }); }
  catch (e) { log.add("debug.copy.error", { message: String(e) }); }
}
let silence = () => {};
onMounted(() => { show(); silence = log.listen(show); });
onUnmounted(() => silence());
</script>

<template>
  <p class="later">{{ t("log.about") }}</p>
  <div class="da"><span class="dim">{{ last }}</span><span class="sp" /><button type="button" @click="log.clear()">{{ t("log.clear") }}</button><button type="button" @click="copy">{{ t("log.copy") }}</button></div>
  <pre id="debugLog" ref="box" class="log" tabindex="0">{{ text }}</pre>
</template>
