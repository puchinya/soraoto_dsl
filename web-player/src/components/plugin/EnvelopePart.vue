<script setup lang="ts">
import { computed, inject, ref } from "vue";
import ParameterControl from "../ParameterControl.vue";
import { scaleOf } from "../parameters.ts";
import { SHOWN, frameOf } from "./context.ts";

/** The times of an envelope as a line with a point for each of them, and a knob for each, too. */
const { stages, height, color, image, frames = 1 } = defineProps<{ stages: Record<string, string>; height: number; color?: string; /** A picture for its knobs. */ image?: string; frames?: number }>();
const s = inject(SHOWN)!, paint = computed(() => color ?? s.color.value), sprite = (path: string) => { const q = s.parameter(path); return image ? frameOf(image, frames, scaleOf({ min: q.min, max: q.max, unit: q.unit }).to(moving.value[path] ?? Number(s.params.value[path])), paint.value) : undefined; }, box = ref<SVGSVGElement>(), moving = ref<Record<string, number>>({}), WIDTH = 1000, HOLD = 160;
const TIMES = ["delay", "attack", "hold", "decay", "release"], paths = computed(() => [...TIMES.slice(0, 4), "sustain", "release"].filter((k) => stages[k]).map((k) => stages[k]));
const value = (k: string) => moving.value[stages[k]] ?? Number(s.params.value[stages[k]]), scale = (k: string) => { const q = s.parameter(stages[k]); return scaleOf({ min: q.min, max: q.max, unit: q.unit }); };
const share = computed(() => (WIDTH - HOLD - 20) / TIMES.filter((k) => stages[k]).length), top = 14, foot = computed(() => height - 14);
const points = computed(() => {
  let x = 10;
  const out: { key: string; x: number; y: number }[] = [], level = stages.sustain ? scale("sustain").to(value("sustain")) : 0, low = foot.value - level * (foot.value - top);
  for (const k of TIMES) { if (k === "release") x += HOLD; if (!stages[k]) continue; x += scale(k).to(value(k)) * share.value; out.push({ key: k, x, y: k === "delay" || k === "release" ? foot.value : k === "decay" ? low : top }); }
  return { out, low, end: out.find((p) => p.key === "release") };
});
const line = computed(() => { const { out, low } = points.value; let d = `M10 ${foot.value}`; for (const p of out) { if (p.key === "release") d += `L${p.x - scale("release").to(value("release")) * share.value} ${low}`; d += `L${p.x} ${p.y}`; } return stages.release ? d : `${d}L${(out.at(-1)?.x ?? 10) + HOLD} ${low}`; });
function grab(k: string, e: PointerEvent) {
  if (e.button) return;
  const el = e.currentTarget as SVGElement, from = { x: e.clientX, y: e.clientY }, at = scale(k).to(value(k)), level = stages.sustain ? scale("sustain").to(value("sustain")) : 0, near = (v: number) => Math.max(0, Math.min(1, v));
  el.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { const r = box.value!.getBoundingClientRect(); moving.value = { [stages[k]]: scale(k).back(near(at + (((m.clientX - from.x) / r.width) * WIDTH) / share.value)), ...(k === "decay" && stages.sustain && { [stages.sustain]: scale("sustain").back(near(level - ((m.clientY - from.y) / r.height) * (height / (foot.value - top)))) }) }; s.move(moving.value); };
  const end = (m: PointerEvent) => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (m.type === "pointerup" && Object.keys(moving.value).length) s.put(moving.value); else s.calm(); moving.value = {}; };
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
</script>

<template>
  <svg ref="box" :viewBox="`0 0 ${WIDTH} ${height}`" preserveAspectRatio="none" class="ui-curve" :style="{ height: `${height}px` }" aria-hidden="true">
    <rect :width="WIDTH" :height="height" fill="var(--e-bg)" /><path :d="`${line}V${foot}H10z`" :fill="paint" opacity=".18" /><path :d="line" fill="none" :stroke="paint" stroke-width="2.5" vector-effect="non-scaling-stroke" />
    <g v-for="p in points.out" :key="p.key" class="ui-point" :data-stage="p.key" @pointerdown="grab(p.key, $event)"><rect :x="p.x - 16" :y="p.y - 14" width="32" height="28" fill="transparent" /><path :d="`M${p.x} ${p.y}h0`" :stroke="paint" /></g>
  </svg>
  <div class="ks"><ParameterControl v-for="path in paths" :key="path" :parameter="s.parameter(path)" :name="s.label(s.parameter(path))" :value="moving[path] ?? s.params.value[path]" :color="paint" :sprite="sprite(path)" @put="s.put({ [path]: $event })" @number="s.put({ [path]: $event })" @move="s.move({ [path]: $event })" @calm="s.calm()" @contextmenu.stop.prevent="s.menu($event, path)" /></div>
</template>
