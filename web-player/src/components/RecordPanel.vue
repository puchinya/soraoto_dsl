<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { recorder, session } from "../core/page.ts";
import { LATES } from "../core/recording/recording.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useRecorder } from "../stores/recorder.ts";
import { useRecording } from "./recording.ts";

const { t } = useI18n(), desk = useDesk(), files = useLibrary(), rec = useRecorder(), { arm } = useRecording(), s = computed(() => rec.state), off = computed(() => !!s.value.now || s.value.saving || s.value.measuring);
const devices = computed(() => { const { input } = files.device; return [{ value: "", label: t("output.usual") }, ...s.value.devices.map((d) => ({ value: d.id, label: d.name })), ...(input && !s.value.devices.some((d) => d.id === input) ? [{ value: input, label: t("record.away") }] : [])]; });
/** One channel after the other, and then two at a time. */
const picks = computed(() => { const n = s.value.input?.channels ?? 1; return [...Array.from({ length: n }, (_, i) => ({ value: `${i}`, label: t("record.mono", { n: i + 1 }) })), ...Array.from({ length: Math.floor(n / 2) }, (_, i) => ({ value: `${2 * i},${2 * i + 1}`, label: t("record.stereo", { a: 2 * i + 1, b: 2 * i + 2 }) }))]; });
const bar = ref<HTMLElement>(), number = ref("–");
let level = 0, told = 0;
onUnmounted(recorder.listenLevel((peak) => {
  level = Math.max(peak, level * 0.85);
  const db = level > 1e-5 ? 20 * Math.log10(level) : -99, now = performance.now();
  bar.value?.style.setProperty("--l", `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100)).toFixed(1)}%`);
  if (now - told > 200) { told = now; number.value = db > -60 ? db.toFixed(0) : "–"; }
}));
async function monitor(on: boolean, box: HTMLInputElement) {
  box.checked = s.value.monitor;
  if (on && !await desk.ask({ title: t("record.monitorAsk"), text: t("record.monitorText"), ok: t("record.monitorDo"), fields: [] })) return;
  await recorder.monitor(on);
}
async function measure() {
  if (!await desk.ask({ title: t("record.measureAsk"), text: t("record.measureText"), ok: t("record.measureDo"), fields: [] })) return;
  const got = await recorder.measure();
  if ("ms" in got) session.say("ok", "record.measured", { ms: got.ms }); else session.say("error", `record.${({ quiet: "heardNone", apart: "heardApart", ended: "heardEnd" } as const)[got.failed]}`);
}
</script>

<template>
  <div class="panel cols record-panel">
    <div v-if="s.trouble" class="record-note" role="alert"><div><b>{{ t(`inputTrouble.${s.trouble}`) }}</b><p>{{ t(`inputFix.${s.trouble}`) }}</p></div><button type="button" class="go" @click="recorder.again()">{{ t("record.retry") }}</button></div>
    <div v-else-if="s.armed !== desk.channel" class="record-note"><div><p>{{ t("record.off", { track: desk.channel }) }}</p></div><button type="button" class="go" :disabled="off" @click="arm(desk.channel)">{{ t("record.arm") }}</button></div>
    <div v-if="!files.shelf.safe" class="record-note"><div><p>{{ t("record.unsafe") }}</p></div></div>
    <section class="card"><h3>{{ t("record.input") }}</h3>
      <label class="so"><span>{{ t("record.device") }}</span><select id="inputDevice" :value="files.device.input" :disabled="off || !s.armed" @change="recorder.choose(($event.target as HTMLSelectElement).value)"><option v-for="d in devices" :key="d.value" :value="d.value">{{ d.label }}</option></select></label>
      <label class="so"><span>{{ t("record.channel") }}</span><select id="inputChannel" :value="s.picks.join()" :disabled="off || !s.input" @change="recorder.pick(($event.target as HTMLSelectElement).value.split(',').map(Number))"><option v-for="p in picks" :key="p.value" :value="p.value">{{ p.label }}</option></select></label>
      <div class="so"><span>{{ t("record.level") }}</span><div class="record-level"><div ref="bar" class="vu" :class="{ hot: s.clipped }" aria-hidden="true"><i /></div><button id="inputPeak" type="button" class="num" :class="{ clipped: s.clipped }" :title="t('record.seen')" :aria-label="t('record.level')" @click="recorder.seen()">{{ s.clipped ? t("record.clipped") : `${number} dB` }}</button></div></div>
      <p class="dim" :class="{ bad: s.input?.changed }">{{ t(s.input?.changed ? "record.filtered" : "record.levelNote") }}</p>
    </section>
    <section class="card"><h3>{{ t("record.monitor") }}</h3>
      <label class="so"><span>{{ t("record.monitorWhat") }}</span><input id="monitor" type="checkbox" role="switch" :checked="s.monitor" :disabled="!s.input" @change="monitor(($event.target as HTMLInputElement).checked, $event.target as HTMLInputElement)" /></label>
      <p class="dim">{{ t(s.monitor ? "record.monitorOn" : "record.monitorOff") }}</p>
    </section>
    <section class="card"><h3>{{ t("record.late") }}</h3>
      <label class="so"><span>{{ t("record.next") }}<small>{{ t(s.guessed ? "record.guessed" : "record.known") }}</small></span><span class="record-ms"><input id="nextLate" type="number" step="1" :min="LATES.min" :max="LATES.max" :value="s.late" :disabled="off || !s.input" @change="recorder.setLate(($event.target as HTMLInputElement).valueAsNumber || 0)" /> ms</span></label>
      <p class="dim">{{ t("record.lateNote") }}</p><button id="measureLate" type="button" :disabled="off || !s.input" @click="measure">{{ t(s.measuring ? "record.measuring" : "record.measure") }}</button>
    </section>
  </div>
</template>
