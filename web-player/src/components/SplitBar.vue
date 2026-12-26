<script setup lang="ts">
/** The border between two areas. `move` gets the place of the pointer, `step` the keys, and `end` comes once after them. */
const { upright = false } = defineProps<{ label: string; value: number; upright?: boolean }>();
const emit = defineEmits<{ move: [e: PointerEvent]; step: [by: number]; end: []; reset: [] }>();
function down(e: PointerEvent) {
  const bar = e.currentTarget as HTMLElement, move = (m: PointerEvent) => emit("move", m), end = () => { bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", end); bar.removeEventListener("pointercancel", end); emit("end"); };
  bar.setPointerCapture(e.pointerId);
  bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", end); bar.addEventListener("pointercancel", end);
}
function key(e: KeyboardEvent) { const by = ({ [upright ? "ArrowLeft" : "ArrowUp"]: -1, [upright ? "ArrowRight" : "ArrowDown"]: 1 } as Record<string, number>)[e.key]; if (by) { e.preventDefault(); emit("step", by); emit("end"); } }
</script>

<template><div class="split" :class="{ upright }" role="separator" tabindex="0" :aria-orientation="upright ? 'vertical' : 'horizontal'" :aria-label="label" :aria-valuenow="Math.round(value)" @pointerdown="down" @keydown="key" @dblclick="emit('reset')" /></template>
