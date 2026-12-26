<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { human, scaleOf } from "../parameters.ts";
import { SHOWN } from "./context.ts";

/** Two numbers at once: one to the side, one upwards. */
const { x, y, label, off = false, height } = defineProps<{ x: string; y: string; label?: string; off?: boolean; height: number }>();
const s = inject(SHOWN)!, pad = ref<HTMLElement>(), moving = ref<[number, number] | null>(null), of = (path: string) => { const q = s.parameter(path); return { q, scale: scaleOf({ min: q.min, max: q.max, unit: q.unit }), value: Number(s.params.value[path]) }; };
const a = computed(() => of(x)), b = computed(() => of(y)), at = computed<[number, number]>(() => moving.value ?? [a.value.scale.to(a.value.value), b.value.scale.to(b.value.value)]), near = (v: number) => Math.max(0, Math.min(1, v));
const values = ([p, r]: [number, number]) => ({ [x]: a.value.scale.back(p), [y]: b.value.scale.back(r) }), text = computed(() => [a.value, b.value].map(({ q, scale }, i) => `${s.label(q)} ${human(scale.back(at.value[i]), q.type === "int" ? "int" : q.unit)}`).join(", "));
function down(e: PointerEvent) {
  if (e.button || off) return;
  const el = pad.value!, move = (m: PointerEvent) => { const r = el.getBoundingClientRect(); moving.value = [near((m.clientX - r.left) / r.width), near(1 - (m.clientY - r.top) / r.height)]; s.move(values(moving.value)); };
  const end = (m: PointerEvent) => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (m.type === "pointerup" && moving.value) s.put(values(moving.value)); else s.calm(); moving.value = null; };
  el.setPointerCapture(e.pointerId);
  move(e);
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
function key(e: KeyboardEvent) { const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key], step = e.shiftKey ? 0.005 : 0.02; if (!by || off) return; e.preventDefault(); e.stopPropagation(); s.put(values([near(at.value[0] + by[0] * step), near(at.value[1] + by[1] * step)])); }
</script>

<template>
  <div class="pc wide"><div ref="pad" class="ui-pad" role="slider" aria-roledescription="XY" :tabindex="off ? -1 : 0" :aria-disabled="off" :aria-label="label ?? `${s.label(a.q)}, ${s.label(b.q)}`" :aria-valuenow="+at[0].toFixed(3)" aria-valuemin="0" aria-valuemax="1" :aria-valuetext="text" :style="{ height: `${height}px` }" @pointerdown="down" @keydown="key"><i :style="{ left: `${at[0] * 100}%`, top: `${(1 - at[1]) * 100}%`, background: s.color.value }" /></div><span>{{ label ?? text }}</span></div>
</template>
