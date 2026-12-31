<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { recorder } from "../core/page.ts";
import { LATES, pairOf } from "../core/recording/recording.ts";
import { clipsOfTrack, lateOf, moveSound } from "../edit/record.ts";
import { useDesk } from "../stores/desk.ts";
import { useRecorder } from "../stores/recorder.ts";
import IconButton from "./IconButton.vue";

/** How late recordings came, and buttons that put them right. */
const { t } = useI18n(), desk = useDesk(), rec = useRecorder(), only = ref(false);
const all = computed(() => (desk.song && desk.linear.has(desk.channel) ? clipsOfTrack(desk.file, desk.song, desk.channel).map((c) => { const path = c.node.file.value.normalize("NFC"); return { ...c, path, origin: rec.state && recorder.origin(path) }; }) : []));
/** The chosen clip or take. Otherwise the last recording. */
const one = computed(() => {
  const { list, track, section } = desk.picks, picked = track === desk.channel && section === null && list.length ? all.value.filter((c) => c.take === null)[list[0]] : undefined, taken = desk.taken ? all.value.filter((c) => c.take === desk.taken) : [], { last } = rec.state;
  return picked ?? taken.find((c) => c.origin) ?? taken[0] ?? (last?.track === desk.channel ? all.value.find((c) => c.path === last.paths.at(-1)) : undefined);
});
const shown = computed(() => !!rec.strip && !!one.value && !rec.state.now && !rec.state.saving), ms = computed(() => { const c = one.value; return c?.origin && desk.song ? lateOf(desk.song, c.sounds, c.origin) : null; });
/** The recordings that were made one after the other. */
const mates = computed(() => { const g = one.value?.origin?.group; return g ? all.value.filter((c) => c.origin?.group === g) : []; }), count = computed(() => new Set(mates.value.map((c) => c.origin!.take)).size);
async function move(by: number) {
  const c = one.value;
  if (!c || !by) return;
  const take = c.origin?.take, group = c.origin?.group, wanted = (path: string, name: string | null) => { const o = recorder.origin(path); return o && group ? (only.value ? o.take === take : o.group === group) : path === c.path && name === c.take; }, next = ms.value === null ? null : ms.value + by;
  if (await desk.edit((s, f, made) => moveSound(s, f, made.song, desk.channel, wanted, by / 1000), next === null ? { key: "record.shifted" } : { key: "record.shiftedTo", values: { ms: next } }) && next !== null) await recorder.setLate(next, pairOf(c.origin!.input, c.origin!.output));
}
async function put(box: HTMLInputElement) {
  const was = ms.value!, next = Math.max(LATES.min, Math.min(LATES.max, Math.round(box.valueAsNumber)));
  if (Number.isFinite(next)) await move(next - was);
  box.value = String(ms.value);
}
const step = (by: number) => move(ms.value === null ? by : Math.max(LATES.min, Math.min(LATES.max, ms.value + by)) - ms.value);
</script>

<template>
  <div v-if="shown" class="late-strip" role="group" :aria-label="t('record.late')">
    <b>{{ t("record.late") }}</b><IconButton small icon="less" :label="t('record.later')" @click="step(-10)" /><template v-if="ms !== null"><input id="late" class="num" type="number" step="1" :min="LATES.min" :max="LATES.max" :value="ms" :aria-label="t('record.lateMs')" @change="put($event.target as HTMLInputElement)" /><span>ms</span></template><IconButton small icon="add" :label="t('record.earlier')" @click="step(10)" />
    <div v-if="count > 1" class="seg pair" role="group" :aria-label="t('record.scope')"><button type="button" :aria-pressed="!only" @click="only = false">{{ t("record.all", { n: count }) }}</button><button type="button" :aria-pressed="only" @click="only = true">{{ t("record.only") }}</button></div>
    <span class="dim" :class="{ hint: ms !== null }">{{ t(ms === null ? "record.unknown" : "record.lateHint") }}</span><IconButton small class="close" icon="close" :label="t('menu.close')" @click="rec.strip = false" />
  </div>
</template>
