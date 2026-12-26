<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { session } from "../core/page.ts";

/** Moves many times in a second, so it writes to the page itself. */
const { channel } = defineProps<{ channel: string }>(), box = ref<HTMLElement>();
let level = 0, silence = () => {};
onMounted(() => { silence = session.listenMeters((peaks) => { const now = peaks?.[channel] ?? 0; level = peaks ? Math.max(now, level * 0.82) : 0; const db = level > 0 ? 20 * Math.log10(level) : -99; box.value?.style.setProperty("--l", `${Math.max(0, Math.min(100, ((db + 48) / 54) * 100)).toFixed(1)}%`); box.value?.classList.toggle("hot", now > 1); }); });
onUnmounted(() => silence());
</script>

<template><div ref="box" class="vu" :data-meter="channel" aria-hidden="true"><i /></div></template>
