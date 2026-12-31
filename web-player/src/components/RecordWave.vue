<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { recorder } from "../core/page.ts";
import { useRecorder } from "../stores/recorder.ts";

/** What comes in while a track is recorded, over the bars of the song. */
const { track, zoom, height, left = 0 } = defineProps<{ track: string; zoom: number; height: number; left?: number }>();
const rec = useRecorder(), box = ref<HTMLElement>(), canvas = ref<HTMLCanvasElement>(), on = computed(() => rec.state.now?.track === track && !rec.state.now.waits);
/** Pixels that are drawn anew each time. What is before them stays plain red. */
const MOST = 1500, STEP = 3;
let frame = 0;
function draw() {
  frame = requestAnimationFrame(draw);
  const c = canvas.value, b = box.value, all = recorder.pulses;
  if (!c || !b) return;
  b.hidden = !all.length;
  if (!all.length) return;
  const start = all[0].beat * zoom, end = Math.max(start + 1, all.at(-1)!.beat * zoom), from = Math.max(start, end - MOST), sharp = devicePixelRatio || 1;
  b.style.left = `${left + start}px`; b.style.width = `${end - start}px`;
  c.width = Math.ceil((end - from) * sharp); c.height = Math.round(height * sharp); c.style.width = `${end - from}px`;
  const pen = c.getContext("2d")!, tops = new Map<number, number>();
  pen.scale(sharp, sharp);
  for (let i = all.length - 1; i >= 0 && all[i].beat * zoom >= from; i--) { const x = Math.floor((all[i].beat * zoom - from) / STEP); tops.set(x, Math.max(tops.get(x) ?? 0, all[i].peak)); }
  pen.fillStyle = "#ffd0d0";
  for (const [x, peak] of tops) { const h = Math.max(1.5, Math.min(1, Math.sqrt(peak)) * height * 0.9); pen.fillRect(x * STEP, (height - h) / 2, STEP - 1, h); }
}
watch(on, (now) => { cancelAnimationFrame(frame); if (now) frame = requestAnimationFrame(draw); }, { immediate: true });
onUnmounted(() => cancelAnimationFrame(frame));
</script>

<template><div v-if="on" ref="box" class="record-wave" hidden :style="{ height: `${height}px` }" aria-hidden="true"><canvas ref="canvas" :style="{ height: `${height}px` }" /></div></template>
