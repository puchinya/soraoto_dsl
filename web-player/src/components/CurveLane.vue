<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { between } from "../../../engine/compiler/automation.ts";
import type { Ease } from "../../../engine/compiler/events.ts";
import { type Ratio, ZERO, ratio } from "../../../engine/compiler/ratio.ts";
import { session } from "../core/page.ts";
import type { Operation } from "../core/session.ts";
import { type Dot, lineOf, numberOf, putLine } from "../edit/curve.ts";
import { exactText, numberText } from "../edit/settings.ts";
import { curvesOf, removeCurve } from "../edit/structure.ts";
import { refuse } from "../edit/text.ts";
import { sectionOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import IconButton from "./IconButton.vue";
import { type Movable, human, scaleOf } from "./parameters.ts";
import { look } from "./theme.ts";

/** The automation curve of one parameter, on the time of the piano roll above. */
const { about, zoom, left, bars, size, step } = defineProps<{ about: Movable; zoom: number; left: number; bars: number; /** Quarter notes in a bar. */ size: Ratio; /** Of the grid. */ step: Ratio }>();
const { t } = useI18n(), desk = useDesk(), canvas = ref<HTMLCanvasElement>(), TOP = 9, BOTTOM = 9, NEAR = 11, EASES = ["linear", "ease_in", "ease_out", "ease_in_out", "step"];
const total = computed(() => size.times(ratio(bars))), scale = computed(() => scaleOf(about.scale)), clamp = (v: number) => Math.max(about.scale.min, Math.min(about.scale.max, v));
const read = (source: string, file: Parameters<Operation>[1]) => lineOf(source, file, desk.section, about.path, bars, size, about.scale.unit);
const line = computed(() => { try { return read(desk.source, desk.file); } catch { return null; } });
function textFor(value: number, like?: string) {
  const v = clamp(value), text = numberText(v, about.scale.unit, like), now = numberOf(text, about.scale.unit);
  // A narrow range needs more digits, and rounding must not leave the range.
  return about.scale.max - about.scale.min < 0.5 || !(now >= about.scale.min && now <= about.scale.max) ? exactText(+v.toPrecision(3), about.scale.unit, "float") : text;
}
const dot = (at: Ratio, value: number, ease = "linear", like?: string): Dot => { const text = textFor(value, like); return { at, value: numberOf(text, about.scale.unit), text, ease }; };
/** What a drag would write. */
const draft = shallowRef<Dot[] | null>(null), held = ref(false), chosen = ref(0);
const written = computed(() => !!line.value?.dots.length), dots = computed(() => draft.value ?? (written.value ? line.value!.dots : line.value ? [dot(ZERO, about.value), dot(total.value, about.value)] : []));
const now = computed<Dot | undefined>(() => dots.value[Math.min(chosen.value, dots.value.length - 1)]), inner = (i: number) => i > 0 && i < dots.value.length - 1;
const operation = (next: readonly Dot[]): Operation => (source, file) => putLine(source, file, desk.section, about.path, read(source, file) ?? refuse("cannot"), next);
async function put(next: readonly Dot[], choose = chosen.value) { chosen.value = choose; await desk.edit(operation(next)); chosen.value = Math.max(0, Math.min(chosen.value, dots.value.length - 1)); }
const swap = (i: number, d: Dot) => dots.value.map((x, n) => (n === i ? d : x));
function remove(i = chosen.value) { if (written.value && inner(i)) void put(dots.value.filter((_, n) => n !== i), i - 1); }
/** The way from point `i` to the next one. */
const shape = (i: number, ease: string) => void put(swap(i, { ...dots.value[i], ease }));
const way = computed(() => { const i = Math.min(chosen.value, dots.value.length - 2); return written.value && dots.value[i] && dots.value[i].value !== dots.value[i + 1].value ? i : null; });
const clear = () => void desk.edit((source, file) => { const c = curvesOf(sectionOf(file, desk.section)).find((x) => x.target.text === about.path); return c ? removeCurve(source, c) : []; });

// The picture
let waiting = 0, offset = 0;
function scroll(x: number) { if (x !== offset) { offset = x; draw(); } }
function draw() { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; paint(); }); }
const yOf = (v: number, h: number) => h - BOTTOM - scale.value.to(v) * (h - TOP - BOTTOM);
function paint() {
  const k = canvas.value;
  if (!k?.clientWidth) return;
  const w = k.clientWidth, h = k.clientHeight, dpr = devicePixelRatio || 1, c = k.getContext("2d")!, l = look.value, list = dots.value, end = total.value.value, far = Math.min(end * zoom, offset + w), hue = desk.color(desk.channel);
  if (k.width !== Math.round(w * dpr) || k.height !== Math.round(h * dpr)) { k.width = Math.round(w * dpr); k.height = Math.round(h * dpr); }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = l.roll; c.fillRect(0, 0, w, h);
  c.save(); c.beginPath(); c.rect(left, 0, w - left, h); c.clip(); c.translate(left - offset, 0);
  // The same lines as in the roll
  const g = step.value * zoom < 5 ? 1 : step.value;
  for (let i = Math.floor(offset / zoom / g); i * g * zoom < far; i++) { const b = i * g, bar = Math.abs(b / size.value - Math.round(b / size.value)) < 1e-6, beat = Math.abs(b - Math.round(b)) < 1e-6; c.fillStyle = bar ? l.bar : beat ? l.beat : l.grid; c.fillRect(b * zoom, 0, 1, h); }
  if (list.length) {
    c.beginPath(); c.moveTo(list[0].at.value * zoom, yOf(list[0].value, h));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], x = a.at.value * zoom, x2 = b.at.value * zoom;
      if (x2 >= offset && x <= offset + w) for (let p = Math.max(x, offset - 3); p < Math.min(x2, offset + w + 3); p += 3) c.lineTo(p, yOf(between(a.value, b.value, (p - x) / (x2 - x), a.ease as Ease), h));
      if (a.ease === "step") c.lineTo(x2, yOf(a.value, h));
      c.lineTo(x2, yOf(b.value, h));
    }
    c.strokeStyle = hue; c.lineWidth = 2; c.globalAlpha = written.value || draft.value ? 1 : 0.55; if (!written.value && !draft.value) c.setLineDash([5, 4]);
    c.stroke(); c.setLineDash([]);
    if (written.value || draft.value) { c.lineTo(list.at(-1)!.at.value * zoom, h); c.lineTo(list[0].at.value * zoom, h); c.globalAlpha = 0.14; c.fillStyle = hue; c.fill(); c.globalAlpha = 1; for (const [i, d] of list.entries()) { c.beginPath(); c.arc(d.at.value * zoom, yOf(d.value, h), i === chosen.value ? 5 : 4, 0, 7); c.fillStyle = i === chosen.value ? l.high : hue; c.fill(); c.strokeStyle = l.roll; c.lineWidth = 1; c.stroke(); } }
    c.globalAlpha = 1;
  }
  c.restore();
  c.fillStyle = l.ruler; c.fillRect(0, 0, left - 1, h); c.font = "10px system-ui, sans-serif"; c.textBaseline = "middle"; c.fillStyle = l.soft;
  c.fillText(human(about.scale.max, about.scale.unit), 4, TOP, left - 7); c.fillText(human(about.scale.min, about.scale.unit), 4, h - BOTTOM, left - 7);
  if (held.value && now.value) { c.font = "11px system-ui, sans-serif"; const text = human(now.value.value, about.scale.unit), wide = c.measureText(text).width + 10, x = Math.min(w - wide - 2, now.value.at.value * zoom - offset + left + 10); c.fillStyle = "#000c"; c.fillRect(x, 3, wide, 17); c.fillStyle = "#fff"; c.fillText(text, x + 5, 12); }
}

// The pointer
function spot(e: { clientX: number; clientY: number }) { const r = canvas.value!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return { line: x, x: x - left + offset, y, h: r.height, value: scale.value.back(Math.max(0, Math.min(1, (r.height - BOTTOM - y) / (r.height - TOP - BOTTOM)))) }; }
type Spot = ReturnType<typeof spot>;
function hit(s: Spot) { let best = -1, far = NEAR; dots.value.forEach((d, i) => { const by = Math.hypot(d.at.value * zoom - s.x, yOf(d.value, s.h) - s.y); if (by < far) { far = by; best = i; } }); return best; }
const snap = (x: number) => { const at = step.times(ratio(Math.max(0, Math.round(x / zoom / step.value)))); return at.compare(total.value) > 0 ? total.value : at; };
const between2 = (at: Ratio, low: Ratio, high: Ratio) => (at.compare(low) < 0 ? low : at.compare(high) > 0 ? high : at);
/** The point at a place: the one that is there, or a new one. */
function begin(s: Spot): { list: Dot[]; i: number; fresh: boolean } {
  const near = written.value ? hit(s) : -1;
  if (near >= 0) return { list: [...dots.value], i: near, fresh: false };
  const at = snap(s.x), list = [...dots.value], same = list.flatMap((d, i) => (d.at.compare(at) === 0 ? [i] : []));
  if (same.length) { const i = same.reduce((a, b) => (Math.abs(list[b].value - s.value) < Math.abs(list[a].value - s.value) ? b : a)); list[i] = dot(at, s.value, list[i].ease, list[i].text); return { list, i, fresh: true }; }
  const i = list.findIndex((d) => d.at.compare(at) > 0), before = list[i - 1];
  list.splice(i, 0, dot(at, s.value, before.ease, before.text));
  return { list, i, fresh: true };
}
/** Whether each of the last two presses has made a point. */
let made = [false, false];
function down(e: PointerEvent) {
  const k = canvas.value!, s = spot(e);
  if (e.button || s.line < left || !line.value || draft.value || s.x > total.value.value * zoom + NEAR) return;
  k.focus({ preventScroll: true });
  const { list, i, fresh } = begin(s), last = list.length - 1, was = list[i];
  let moved = fresh;
  made = [made[1], fresh];
  chosen.value = i;
  held.value = true;
  if (fresh) draft.value = list;
  const go = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId || (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3)) return;
    moved = true;
    const p = spot(m), at = i === 0 || i === last ? was.at : Math.abs(m.clientX - e.clientX) < 3 ? was.at : between2(snap(p.x), list[i - 1].at, list[i + 1].at);
    draft.value = list.map((d, n) => (n === i ? dot(at, p.value, was.ease, was.text) : d));
    session.preview(operation(draft.value));
  };
  const stop = async (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    k.removeEventListener("pointermove", go); k.removeEventListener("pointerup", stop); k.removeEventListener("pointercancel", stop);
    held.value = false;
    const next = draft.value;
    if (next && m.type === "pointerup") await put(next, i); else session.calm();
    draft.value = null;
  };
  try { k.setPointerCapture(e.pointerId); } catch { /* A made up event has no pointer. */ }
  k.addEventListener("pointermove", go); k.addEventListener("pointerup", stop); k.addEventListener("pointercancel", stop);
}
/** The second press of two takes a point away, but not one that the first press has made. */
function twice(e: MouseEvent) { if (made.includes(true)) return; const i = hit(spot(e)); if (i >= 0) remove(i); }
function menu(e: MouseEvent) {
  if (!line.value || !written.value) return;
  const s = spot(e), i = hit(s), at = s.x / zoom, from = Math.max(0, Math.min(dots.value.length - 2, i >= 0 ? i : dots.value.findLastIndex((d) => d.at.value <= at)));
  chosen.value = i >= 0 ? i : from;
  desk.openMenu(e, [
    ...EASES.map((x) => ({ label: t(`eases.${x}`), on: dots.value[from].ease === x, off: dots.value[from].value === dots.value[from + 1].value, run: () => shape(from, x) })), null,
    { label: t("automation.erasePoint"), keys: "Delete", off: i < 0 || !inner(i), run: () => remove(i) }, { label: t("automation.asText"), run: () => { desk.tab = "automation"; } }, { label: t("automation.erase"), red: true, off: !line.value.own, run: clear },
  ]);
}
function key(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || !line.value) return;
  const up = { ArrowUp: 0.02, ArrowDown: -0.02 }[e.key], by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], erases = e.key === "Delete" || e.key === "Backspace", list = dots.value, i = Math.min(chosen.value, list.length - 1), d = list[i];
  if (!up && !by && !erases && e.key !== "Enter") return;
  e.preventDefault(); e.stopPropagation();
  if (erases) remove(i);
  else if (up) void put(swap(i, dot(d.at, scale.value.back(Math.max(0, Math.min(1, scale.value.to(d.value) + up))), d.ease, d.text)));
  else if (by && !e.shiftKey) chosen.value = Math.max(0, Math.min(list.length - 1, i + by));
  else if (by) { if (inner(i)) void put(swap(i, { ...d, at: between2(d.at.plus(step.times(ratio(by))), list[i - 1].at, list[i + 1].at) })); }
  else {
    // A new point in the middle of the way to the next one
    const from = Math.min(i, list.length - 2), a = list[from], b = list[from + 1], at = snap(((a.at.value + b.at.value) / 2) * zoom);
    if (at.compare(a.at) <= 0 || at.compare(b.at) >= 0) return;
    void put([...list.slice(0, from + 1), dot(at, between(a.value, b.value, at.minus(a.at).over(b.at.minus(a.at)).value, a.ease as Ease), a.ease, a.text), ...list.slice(from + 1)], from + 1);
  }
}
const spoken = computed(() => { const d = now.value; return d ? t("automation.spoken", { value: human(d.value, about.scale.unit), bar: Math.floor(d.at.value / size.value) + 1, beat: +((d.at.value % size.value) + 1).toFixed(2) }) : ""; });
let silence = () => {};
onMounted(() => { const seen = new ResizeObserver(draw); seen.observe(canvas.value!); silence = () => seen.disconnect(); draw(); });
onUnmounted(() => { cancelAnimationFrame(waiting); silence(); });
watch(() => [dots.value, chosen.value, held.value, zoom, step, about, look.value], draw);
defineExpose({ scroll });
</script>

<template>
  <div class="lane-head"><slot />
    <template v-if="line"><span class="dim">{{ written ? spoken : t("automation.press") }}</span><span class="sp" />
      <select v-if="way !== null" :aria-label="t('automation.shape')" :title="t('automation.shape')" :value="dots[way].ease" @change="shape(way, ($event.target as HTMLSelectElement).value)"><option v-for="x in EASES" :key="x" :value="x">{{ t(`eases.${x}`) }}</option></select>
      <IconButton v-if="written" small icon="less" :label="t('automation.erasePoint')" hint="Delete" :disabled="!inner(chosen)" @click="remove()" /><IconButton v-if="written && line.own" small icon="trash" :label="t('automation.erase')" @click="clear" /></template>
    <template v-else><span class="dim">{{ t("automation.complex") }}</span><button type="button" class="key" @click="desk.tab = 'automation'">{{ t("automation.asText") }}</button></template>
  </div>
  <canvas ref="canvas" class="curve-lane" tabindex="0" role="slider" :aria-label="about.label" :aria-valuemin="about.scale.min" :aria-valuemax="about.scale.max" :aria-valuenow="now?.value" :aria-valuetext="line ? spoken : t('automation.complex')" @pointerdown="down" @dblclick="twice" @contextmenu.prevent="menu" @keydown="key" />
</template>
