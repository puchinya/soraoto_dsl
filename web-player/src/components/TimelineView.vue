<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { useSession } from "../stores/session.ts";
import { drawTimeline, scaleOf } from "./timeline.ts";

const { t, locale } = useI18n(), store = useSession(), canvas = ref<HTMLCanvasElement>();
let beat: number | null = null, silence = () => {}, watched: ResizeObserver | undefined;

function draw() {
  const { view, muted, solo } = store.state, element = canvas.value, c = element?.getContext("2d");
  if (!element || !c) return;
  const { clientWidth: width, clientHeight: height } = element, scale = devicePixelRatio || 1;
  if (!view || !width) return;
  const [w, h] = [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
  if (element.width !== w || element.height !== h) { element.width = w; element.height = h; }
  c.setTransform(scale, 0, 0, scale, 0, 0);
  drawTimeline(c, view, { width, height, beat, chords: t("mixer.chords"), audible: (name) => (solo.size ? solo.has(name) : !muted.has(name)) });
}
function seek(event: MouseEvent) {
  const { view } = store.state, box = canvas.value!.getBoundingClientRect();
  if (view) void session.seek(scaleOf(view, box.width).beatAt(event.clientX - box.left));
}
onMounted(() => {
  silence = session.listenPlace((next) => { beat = next; draw(); });
  // Also when a narrow screen shows the timeline again.
  watched = new ResizeObserver(draw);
  watched.observe(canvas.value!);
});
watch([() => store.state.view, () => store.state.muted, () => store.state.solo, locale], draw);
onUnmounted(() => { silence(); watched?.disconnect(); });
</script>

<template><div id="timelineWrap"><canvas id="timeline" ref="canvas" :aria-label="t('mixer.timeline')" @click="seek" /></div></template>
