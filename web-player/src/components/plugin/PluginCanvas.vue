<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Float } from "../../../../engine/host/cbor.ts";
import { colorNumber, draw } from "../../core/plugin/drawing.ts";
import type { Region } from "../../core/plugin/editor.ts";
import { useLibrary } from "../../stores/library.ts";
import { SHOWN } from "./context.ts";

/** An area that the plugin draws. It gets the pointer and the keys, and tells which places can be used (spec §70.9). */
const { id, height, label } = defineProps<{ id: string; height: number; label?: string }>();
const { locale } = useI18n(), files = useLibrary(), s = inject(SHOWN)!, { panel, view, entry } = s, el = ref<HTMLCanvasElement>(), box = ref<HTMLElement>(), about = computed(() => entry.canvases!.find((c) => c.id === id)!), drawing = computed(() => view.value.drawings[id]), clicks = { at: 0, x: 0, y: 0, n: 0 };
const CURSORS: Record<string, string> = { resize_x: "ew-resize", resize_y: "ns-resize" }, f = (v: number) => new Float(v), keys = (e: MouseEvent | KeyboardEvent) => (e.shiftKey ? 1 : 0) + (e.ctrlKey ? 2 : 0) + (e.altKey ? 4 : 0) + (e.metaKey ? 8 : 0);
const pictures = new Map<string, HTMLImageElement>();
function picture(path: string) { let p = pictures.get(path); if (!p) { const src = s.picture(path); if (!src) return undefined; p = new Image(); p.onload = paint; p.src = src; pictures.set(path, p); } return p.complete && p.naturalWidth ? p : undefined; }
function paint() { const c = el.value, g = c?.getContext("2d"); if (c && g && drawing.value) draw(g, drawing.value, c.width / c.clientWidth || 1, getComputedStyle(c).fontFamily, picture); }
function measure() {
  const c = el.value, b = box.value;
  if (!c || !b || !b.clientWidth) return;
  const scale = window.devicePixelRatio || 1, width = b.clientWidth, css = getComputedStyle(b), color = (name: string) => colorNumber(css.getPropertyValue(name));
  if (c.width !== Math.round(width * scale) || c.height !== Math.round(height * scale)) { c.width = Math.round(width * scale); c.height = Math.round(height * scale); paint(); }
  panel.canvas(id, { width: f(width), height: f(height), scale: f(scale), language: locale.value, theme: { accent: colorNumber(css.getPropertyValue("--ui-solid")), background: color("--e-bg"), surface: color("--p2"), text: color("--ink"), dim: color("--dim"), line: color("--e-line") }, knob_mode: "linear" });
}
const watching = new ResizeObserver(measure);
onMounted(() => { measure(); watching.observe(box.value!); });
onBeforeUnmount(() => { watching.disconnect(); panel.uncanvas(id); });
watch(drawing, paint, { flush: "post" });
watch([locale, () => files.settings.theme], measure, { flush: "post" });

const spot = (e: MouseEvent) => { const r = el.value!.getBoundingClientRect(); return { x: f(((e.clientX - r.left) * el.value!.clientWidth) / r.width), y: f(((e.clientY - r.top) * el.value!.clientHeight) / r.height), modifiers: keys(e) }; };
const regionAt = (e: MouseEvent) => { const { x, y } = spot(e); return drawing.value?.regions.findLast((r) => x.value >= r.x && x.value < r.x + r.width && y.value >= r.y && y.value < r.y + r.height); };
const send = (kind: string, more: object = {}) => panel.send({ canvas: id, kind, ...more });
const pointer = (kind: string, e: PointerEvent) => send(kind, { ...spot(e), id: e.pointerId < 0 ? 0 : e.pointerId, button: Math.max(0, e.button), clicks: clicks.n, pressure: f(e.pressure) });
function down(e: PointerEvent) {
  if (e.button === 2) return;
  const near = e.timeStamp - clicks.at < 400 && Math.hypot(e.clientX - clicks.x, e.clientY - clicks.y) < 6;
  Object.assign(clicks, { at: e.timeStamp, x: e.clientX, y: e.clientY, n: near ? clicks.n + 1 : 1 });
  el.value!.setPointerCapture(e.pointerId);
  pointer("pointer_down", e);
}
const pathOf = (r?: Region) => (r?.parameter_id === undefined || r.parameter_id === null ? null : entry.parameters.find((p) => p.id === r.parameter_id && about.value.parameters.includes(p.id!))?.path ?? null);
function menu(e: MouseEvent, r = regionAt(e)) { const path = pathOf(r); if (path === null) return; e.preventDefault(); e.stopPropagation(); s.menu(e, path); }
function key(kind: "key_down" | "key_up", e: KeyboardEvent, r: Region) {
  if (e.key === "Tab" || e.metaKey || e.ctrlKey) return;
  const by = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05 }[e.key];
  e.preventDefault(); e.stopPropagation();
  if (r.role === "slider" && by) { if (kind === "key_down") send("region_set", { region: r.id, value: f(Math.max(0, Math.min(1, (r.value ?? 0) + (e.shiftKey ? by / 5 : by)))) }); return; }
  if (r.role === "checkbox" && e.key === " ") { if (kind === "key_down") send("region_set", { region: r.id, value: f(r.value ? 0 : 1) }); return; }
  send(kind, { key: e.key, modifiers: keys(e), region: r.id });
}
const role = (r: Region) => ({ slider: "slider", button: "button", checkbox: "checkbox", option: "radio", image: "img" })[r.role];
</script>

<template>
  <div ref="box" class="ui-canvas" :data-canvas="id" role="group" :aria-label="label ?? about.description" :style="{ height: `${height}px` }">
    <canvas ref="el" aria-hidden="true" :style="{ cursor: CURSORS[drawing?.cursor ?? ''] ?? drawing?.cursor }" @pointerdown="down" @pointermove="pointer('pointer_move', $event)" @pointerup="$event.button === 2 || pointer('pointer_up', $event)" @pointercancel="pointer('pointer_cancel', $event)" @wheel.prevent="send('wheel', { ...spot($event), dx: f($event.deltaX), dy: f($event.deltaY) })" @contextmenu="menu($event)" />
    <span v-for="r in drawing?.regions" :key="r.id" :data-region="r.id" :role="role(r)" :tabindex="r.role === 'image' ? undefined : 0" :aria-label="r.label" :aria-valuemin="r.role === 'slider' ? 0 : undefined" :aria-valuemax="r.role === 'slider' ? 1 : undefined" :aria-valuenow="r.role === 'slider' ? r.value ?? 0 : undefined" :aria-valuetext="r.role === 'slider' ? r.value_text ?? undefined : undefined" :aria-checked="r.role === 'checkbox' || r.role === 'option' ? !!r.value : undefined"
      :style="{ left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` }" @focus="send('focus')" @blur="send('blur')" @keydown="key('key_down', $event, r)" @keyup="key('key_up', $event, r)" />
  </div>
</template>
