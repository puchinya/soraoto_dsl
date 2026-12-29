<script setup lang="ts">
import { onUnmounted, ref, watch } from "vue";
import { session } from "../core/page.ts";
import { POINTS, SILENT } from "../core/spectrum.ts";

/** The frequencies of a channel while it plays, from 20 Hz to 20 kHz over 1000 units, in a drawing of this height. It moves many times in a second, so it writes to the page itself. */
const { channel, height } = defineProps<{ channel: string; height: number }>(), line = ref<SVGPathElement>();
/** The lowest level that is drawn, and how far a level falls from one picture to the next, both in dB. */
const FLOOR = -96, FALL = 1.2;
const levels = new Float32Array(POINTS).fill(SILENT);
function draw(now: Float32Array | null) {
  if (!now) { levels.fill(SILENT); line.value?.removeAttribute("d"); return; }
  let d = `M0 ${height}`, some = false;
  for (let i = 0; i < POINTS; i++) { const v = levels[i] = Math.max(now[i], levels[i] - FALL); some ||= v > FLOOR; d += `L${(i / (POINTS - 1) * 1000).toFixed(1)} ${Math.max(0, Math.min(1, v / FLOOR) * height).toFixed(1)}`; }
  if (some) line.value?.setAttribute("d", `${d}L1000 ${height}Z`); else line.value?.removeAttribute("d");
}
let silence = () => {};
watch(() => channel, (c) => { silence(); draw(null); silence = session.listenSpectrum(c, draw); }, { immediate: true });
onUnmounted(() => silence());
</script>

<template><path ref="line" class="spectrum" :data-spectrum="channel" aria-hidden="true" /></template>
