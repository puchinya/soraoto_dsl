<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import { human, scaleOf } from "./parameters.ts";

const { value, min, max, unit = "none", label, color = "var(--acc)" } = defineProps<{ label: string; value: number; min: number; max: number; unit?: string; color?: string; off?: boolean; bare?: boolean; sprite?: Record<string, string> }>();
/** `move` comes while it turns, and `change` once at the end. */
const emit = defineEmits<{ move: [value: number]; change: [value: number]; calm: [] }>();
const { t } = useI18n(), scale = computed(() => scaleOf({ min, max, unit })), turning = ref<number | null>(null), typing = ref<string | null>(null), field = ref<HTMLInputElement>();
const place = computed(() => turning.value ?? scale.value.to(value)), now = computed(() => (turning.value === null ? value : scale.value.back(turning.value))), angle = (x: number) => ((-225 + 270 * x) * Math.PI) / 180, on = (r: number, x: number) => `${(26 + r * Math.cos(angle(x))).toFixed(2)} ${(26 + r * Math.sin(angle(x))).toFixed(2)}`;
const arc = (x: number) => `M${on(21, 0)}A21 21 0 ${270 * x > 180 ? 1 : 0} 1 ${on(21, x)}`;
const factor = computed(() => (unit === "seconds" ? 1000 : 1)), suffix = computed(() => ({ seconds: "ms", hz: "Hz", db: "dB" })[unit] ?? "");
function down(e: PointerEvent) {
  if (e.button || typing.value !== null) return;
  const el = e.currentTarget as HTMLElement, y = e.clientY, from = place.value;
  el.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { if (turning.value === null && Math.abs(y - m.clientY) < 3) return; turning.value = Math.max(0, Math.min(1, from + (y - m.clientY) / (m.shiftKey ? 700 : 170))); emit("move", now.value); };
  const end = (m: PointerEvent) => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (turning.value === null) return; if (m.type === "pointerup") emit("change", now.value); else emit("calm"); turning.value = null; };
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
async function type() { typing.value = String(+(value * factor.value).toFixed(2)); await nextTick(); field.value?.select(); }
function typed(use: boolean) { const v = Number(typing.value) / factor.value; if (typing.value === null) return; const some = typing.value.trim() !== ""; typing.value = null; if (use && some && Number.isFinite(v) && v !== value) emit("change", Math.max(min, Math.min(max, v))); }
function key(e: KeyboardEvent) {
  if (typing.value !== null) return;
  const by = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1 }[e.key];
  if (by) { e.preventDefault(); e.stopPropagation(); emit("change", scale.value.back(Math.max(0, Math.min(1, place.value + (e.shiftKey ? by / 4 : by))))); } else if (e.key === "Enter") { e.preventDefault(); void type(); }
}
</script>

<template>
  <div class="kn" role="slider" :tabindex="off ? -1 : 0" :aria-label="label" :aria-valuemin="min" :aria-valuemax="max" :aria-valuenow="+now.toFixed(3)" :aria-valuetext="human(now, unit)" :aria-disabled="off" :title="`${label}: ${t('knob.hint')}`" @pointerdown="off || down($event)" @dblclick="off || type()" @keydown="off || key($event)">
    <i v-if="sprite" class="ui-sprite" :style="sprite" />
    <svg v-else viewBox="0 0 52 52" aria-hidden="true"><path :d="arc(1)" stroke="var(--k-bg)" stroke-width="5" fill="none" /><path :d="arc(Math.max(0.002, place))" :stroke="color" stroke-width="5" fill="none" /><circle cx="26" cy="26" r="15" fill="var(--k-face)" /><path :d="`M${on(6, place)}L${on(13, place)}`" stroke="var(--high)" stroke-width="2.5" stroke-linecap="round" /></svg>
    <span v-if="!bare">{{ label }}</span>
    <div v-if="typing === null">{{ human(now, unit) }}</div><div v-else><input ref="field" v-model="typing" :aria-label="t('knob.value', { name: label })" @keydown.enter.stop="typed(true)" @keydown.esc.stop="typed(false)" @keydown.stop @blur="typed(true)" />{{ suffix }}</div>
  </div>
</template>
