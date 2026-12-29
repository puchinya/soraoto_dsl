<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef } from "vue";
import { useI18n } from "vue-i18n";
import { BUFFERS, MOST_MEASURED, bufferFor, soundBytes } from "../../../engine/host/remote.ts";
import { server } from "../core/page.ts";
import { BITRATES } from "../core/plugin/server.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useServer } from "../stores/server.ts";
import { useSession } from "../stores/session.ts";
import SettingRow from "./SettingRow.vue";
import { megabytes } from "./serverActions.ts";

/** How much of the voices is there before a song plays (spec §31.16), and the measuring of the line that helps to choose it (spec §71.4). */
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), it = useServer(), store = useSession(), on = computed(() => it.state.mode === "on");
const stop = shallowRef<AbortController | null>(null), used = shallowRef(0), wrong = shallowRef("");
const seconds = (n: number) => t("buffer.seconds", { n }), found = computed(() => files.device.line), advice = computed(() => found.value && bufferFor(found.value, soundBytes(BITRATES[it.state.quality])));
const pace = computed(() => { const { speed } = store.state; return speed === null ? "" : t("buffer.pace", { n: speed }); });
const megabits = (bytes: number) => { const n = bytes * 8 / 1e6; return n < 10 ? n.toFixed(1) : String(Math.round(n)); };
const note = computed(() => {
  if (stop.value) return t("buffer.measuring", { used: megabytes(used.value), most: megabytes(MOST_MEASURED) });
  const cost = t("buffer.cost", { most: megabytes(MOST_MEASURED) }), f = found.value;
  if (wrong.value) return `${wrong.value} ${cost}`;
  if (!f) return cost;
  return [t("buffer.found", { trip: f.trip < 1 ? "<1" : Math.round(f.trip), speed: f.speed === null ? "–" : megabits(f.speed), used: megabytes(f.used) }), f.speed === null ? t("buffer.unknown") : advice.value === null ? t("buffer.slow") : t("buffer.advice", { time: seconds(advice.value) }), cost].join(" ");
});
async function measure() {
  const own = stop.value = new AbortController();
  [used.value, wrong.value] = [0, ""];
  try { const m = await server.measure({ signal: own.signal, used: (n) => { used.value = n; } }); if (own.signal.aborted) wrong.value = t("buffer.ended", { used: megabytes(m.used) }); else await desk.device({ line: { ...m, at: Date.now() } }); }
  catch { wrong.value = t("buffer.failed", { used: megabytes(used.value) }); }
  stop.value = null;
}
onBeforeUnmount(() => stop.value?.abort());
</script>

<template>
  <SettingRow :label="t('buffer.title')" :note="[t('buffer.note'), pace].filter(Boolean).join(' ')" :value="String(files.device.buffer)" :options="[0, ...BUFFERS].map((n) => ({ value: String(n), label: n ? seconds(n) : t('buffer.auto') }))" @choose="desk.device({ buffer: Number($event) })" />
  <SettingRow v-if="it.shown" :label="t('buffer.measure')" :note="note"><span id="measure" class="da" :data-used="stop ? used : found?.used">
    <button v-if="stop" type="button" @click="stop.abort()">{{ t("buffer.stop") }}</button>
    <template v-else><button v-if="advice && advice !== files.device.buffer" type="button" @click="desk.device({ buffer: advice })">{{ t("buffer.use", { time: seconds(advice) }) }}</button><button type="button" :disabled="!on" @click="measure">{{ t(found ? "buffer.again" : "buffer.do") }}</button></template>
  </span></SettingRow>
</template>
