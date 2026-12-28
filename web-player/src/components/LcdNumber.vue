<script setup lang="ts">
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";

/** A number of the display. It is dragged up and down or right and left, typed over, or changed with the arrow keys. */
defineOptions({ inheritAttrs: false });
const { value, min, max, step = 8, digits = 0, fraction = 0 } = defineProps<{ label: string; value: number; min: number; max: number; /** Pixels of a drag for 1. */ step?: number; /** It fills up to this many digits with pale zeros. */ digits?: number; fraction?: number; hint?: string; off?: boolean }>();
/** `move` comes while it is dragged, and `change` once at the end. `calm` ends a drag without a change. */
const emit = defineEmits<{ move: [value: number]; change: [value: number]; calm: [] }>();
const { t } = useI18n(), field = ref<HTMLInputElement>(), zeros = ref<HTMLElement>(), box = ref<HTMLElement>();
const fit = (v: number) => Math.max(min, Math.min(max, +v.toFixed(fraction)));
let held = false, now = value;
/** It changes many times a second while a song plays, so it writes to the page itself, but not over the hand of the user. */
function show(next: number) { now = next; if (held || !field.value || document.activeElement === field.value) return; write(next); }
function write(v: number) { field.value!.value = String(v); if (zeros.value) zeros.value.textContent = "0".repeat(Math.max(0, digits - String(Math.abs(v)).length)); }
defineExpose({ show });
watch(() => value, show);
watch(field, (f) => { if (f) write(now); });

function down(e: PointerEvent) {
  const el = field.value!;
  if (e.button || el.disabled || document.activeElement === el) return;
  // The field gets the keys only after a press without a drag.
  e.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  // Right counts as up: there is little room above the display.
  const start = e.clientX - e.clientY, from = now, way = (m: PointerEvent) => m.clientX - m.clientY - start;
  let to = from, dragged = false;
  box.value!.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => {
    if (!dragged && Math.abs(way(m)) < 4) return;
    dragged = held = true;
    const next = fit(from + Math.round(way(m) / step));
    if (next !== to) { to = next; write(to); emit("move", to); }
  };
  const end = (m: PointerEvent) => {
    box.value!.removeEventListener("pointermove", move); box.value!.removeEventListener("pointerup", end); box.value!.removeEventListener("pointercancel", end);
    held = false;
    if (m.type === "pointerup" && !dragged) { el.focus(); el.select(); return; }
    if (m.type === "pointerup" && to !== from) emit("change", to); else if (dragged) emit("calm");
    write(now);
  };
  box.value!.addEventListener("pointermove", move); box.value!.addEventListener("pointerup", end); box.value!.addEventListener("pointercancel", end);
}
/** Some browsers move the focus with the mouse event that follows. */
function hold(e: MouseEvent) { if (document.activeElement !== field.value) e.preventDefault(); }
function typed() {
  const text = field.value!.value.normalize("NFKC").trim(), v = Number(text);
  if (text && Number.isFinite(v) && fit(v) !== now) emit("change", fit(v));
  write(now);
}
function key(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.key === "Enter") field.value!.blur();
  else if (e.key === "Escape") { e.stopPropagation(); write(now); field.value!.blur(); }
  else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const v = Number(field.value!.value), next = fit((Number.isFinite(v) ? v : now) + (e.key === "ArrowUp" ? 1 : -1));
    if (next !== now) { emit("change", next); field.value!.value = String(next); field.value!.select(); }
  }
}
</script>

<template>
  <span ref="box" class="turn" :class="{ off }" :title="hint || `${label}: ${t('lcd.hint')}`" @pointerdown="down" @mousedown="hold"><i v-if="digits" ref="zeros" aria-hidden="true" /><input ref="field" v-bind="$attrs" class="num" type="text" inputmode="decimal" autocomplete="off" role="spinbutton" :aria-label="label" :aria-valuemin="min" :aria-valuemax="max" :disabled="off" @change="typed" @blur="write(now)" @keydown="key" /></span>
</template>
