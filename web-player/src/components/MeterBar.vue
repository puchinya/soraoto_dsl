<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { session } from "../core/page.ts";

const { channel } = defineProps<{ channel: string }>();
/** The meter shows -60 to 0 dB, and CLIP for a while after a sample above full scale. */
const FLOOR = -60, CLIP = 1800;
const root = ref<HTMLElement>(), fill = ref<HTMLElement>(), top = ref<HTMLElement>(), readout = ref<HTMLElement>();
let clipped = 0, silence = () => {};

// It moves ten times a second, so it writes to the page itself.
function show(peaks: Record<string, number> | null) {
  const peak = peaks?.[channel] ?? 0, db = peak > 1e-5 ? 20 * Math.log10(peak) : -Infinity, now = performance.now();
  const place = `${Math.max(0, Math.min(100, (db - FLOOR) / -FLOOR * 100)).toFixed(1)}%`;
  fill.value!.style.width = place;
  top.value!.style.left = place;
  readout.value!.textContent = db <= FLOOR ? "−∞" : db.toFixed(0);
  clipped = !peaks ? 0 : peak > 1 ? now + CLIP : clipped;
  root.value!.classList.toggle("clip", clipped > now);
}
onMounted(() => { silence = session.listenMeters(show); });
onUnmounted(() => silence());
</script>

<template>
  <div ref="root" class="meter">
    <div class="meter-rail"><div ref="fill" class="meter-fill" /><div ref="top" class="meter-peak" /><span class="clip-badge">CLIP</span></div>
    <span ref="readout" class="meter-readout">−∞</span>
  </div>
</template>
