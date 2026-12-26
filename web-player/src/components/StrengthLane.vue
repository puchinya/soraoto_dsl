<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { look } from "./theme.ts";

/** How hard each note is played, as a bar under it. Notes that sound at once share one. */
export interface Hit { at: number; value: number; chosen: boolean; own: boolean }
const { hits, zoom, left, color } = defineProps<{ hits: Hit[]; zoom: number; left: number; color: string }>();
const emit = defineEmits<{ change: [values: Map<number, number>, e: PointerEvent] }>();
const { t } = useI18n(), canvas = ref<HTMLCanvasElement>(), TOP = 5, BOTTOM = 5;
/** The values that a drag would set, by the index of the bar. */
const drawn = ref(new Map<number, number>()), label = ref<{ x: number; value: number } | null>(null);
/** How far the roll above has gone. It draws only this, not the page. */
let waiting = 0, offset = 0;
function scroll(x: number) { if (x !== offset) { offset = x; draw(); } }
function draw() { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; now(); }); }
function now() {
  const k = canvas.value;
  if (!k?.clientWidth) return;
  const w = k.clientWidth, h = k.clientHeight, dpr = devicePixelRatio || 1, high = h - TOP - BOTTOM, c = k.getContext("2d")!;
  if (k.width !== Math.round(w * dpr) || k.height !== Math.round(h * dpr)) { k.width = Math.round(w * dpr); k.height = Math.round(h * dpr); }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = look.value.roll; c.fillRect(0, 0, w, h);
  c.fillStyle = look.value.grid; for (const v of [0.5, 1]) c.fillRect(left, h - BOTTOM - v * high, w - left, 1);
  c.save(); c.beginPath(); c.rect(left, 0, w - left, h); c.clip(); c.translate(left - offset, 0);
  hits.forEach((n, i) => {
    const x = n.at * zoom + 1, v = drawn.value.get(i) ?? n.value, y = h - BOTTOM - v * high;
    if (x < offset - 8 || x > offset + w) return;
    c.fillStyle = n.chosen || drawn.value.has(i) ? look.value.high : color;
    // What the song decides, not the note, is fainter.
    c.globalAlpha = n.own || n.chosen || drawn.value.has(i) ? 1 : 0.55;
    c.fillRect(x, y, 3, h - BOTTOM - y); c.beginPath(); c.arc(x + 1.5, y, 3.5, 0, 7); c.fill();
  });
  c.globalAlpha = 1;
  c.restore();
  c.fillStyle = look.value.ruler; c.fillRect(0, 0, left - 1, h); c.font = "11px system-ui, sans-serif"; c.textBaseline = "middle";
  c.fillStyle = look.value.soft; c.fillText(t("notes.strength"), 5, h / 2, left - 8);
  if (label.value) { const text = `${Math.round(label.value.value * 100)}%`, x = Math.min(w - 40, label.value.x + 10); c.fillStyle = "#000c"; c.fillRect(x, 4, 38, 17); c.fillStyle = "#fff"; c.fillText(text, x + 5, 13); }
}
function down(e: PointerEvent) {
  const k = canvas.value!, r = k.getBoundingClientRect(), high = r.height - TOP - BOTTOM;
  if (e.button || e.clientX - r.left < left) return;
  const spot = (m: PointerEvent) => ({ x: m.clientX - r.left - left + offset, v: Math.round(Math.max(0.01, Math.min(1, (r.bottom - BOTTOM - m.clientY) / high)) * 100) / 100 });
  const near = (x: number) => { let best = -1, far = 9; hits.forEach((n, i) => { const d = Math.abs(n.at * zoom + 2.5 - x); if (d < far) { far = d; best = i; } }); return best; };
  const first = near(spot(e).x), together = first >= 0 && hits[first].chosen && hits.filter((n) => n.chosen).length > 1;
  let before = spot(e);
  const go = (m: PointerEvent) => {
    const p = spot(m), next = new Map(drawn.value);
    // The chosen notes keep their differences. Otherwise the pointer draws over the bars it passes.
    if (together) { const by = p.v - hits[first].value; hits.forEach((n, i) => { if (n.chosen) next.set(i, Math.round(Math.max(0.01, Math.min(1, n.value + by)) * 100) / 100); }); }
    else { const i = near(p.x), a = Math.min(before.x, p.x), b = Math.max(before.x, p.x); if (i >= 0) next.set(i, p.v); hits.forEach((n, j) => { const x = n.at * zoom + 2.5; if (j !== i && x > a && x < b) next.set(j, Math.round((before.v + ((p.v - before.v) * (x - before.x)) / (p.x - before.x)) * 100) / 100); }); }
    before = p;
    drawn.value = next;
    label.value = next.size ? { x: m.clientX - r.left, value: p.v } : null;
  };
  const stop = (m: PointerEvent) => {
    k.removeEventListener("pointermove", go); k.removeEventListener("pointerup", stop); k.removeEventListener("pointercancel", stop);
    if (m.type === "pointerup" && drawn.value.size) emit("change", drawn.value, m);
    drawn.value = new Map(); label.value = null;
  };
  try { k.setPointerCapture(e.pointerId); } catch { /* A made up event has no pointer. */ }
  k.addEventListener("pointermove", go); k.addEventListener("pointerup", stop); k.addEventListener("pointercancel", stop);
  go(e);
}
let silence = () => {};
onMounted(() => { const seen = new ResizeObserver(draw); seen.observe(canvas.value!); silence = () => seen.disconnect(); draw(); });
onUnmounted(() => { cancelAnimationFrame(waiting); silence(); });
watch(() => [hits, zoom, color, drawn.value, label.value, look.value, t("notes.strength")], draw);
defineExpose({ scroll });
</script>

<template><canvas ref="canvas" class="strength" role="img" :aria-label="t('notes.strengthOf')" :title="t('notes.strengthHint')" @pointerdown="down" /></template>
