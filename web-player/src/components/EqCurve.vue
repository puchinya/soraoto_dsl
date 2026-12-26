<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { CatalogParameter } from "../../../engine/compiler/catalog.ts";
import ParameterControl from "./ParameterControl.vue";
import { human } from "./parameters.ts";

/** The bands of an EQ as points on its curve. */
const { values, parameters, color } = defineProps<{ values: Record<string, unknown>; parameters: CatalogParameter[]; color: string }>();
const emit = defineEmits<{ put: [values: Record<string, string | number>]; move: [values: Record<string, string | number>]; calm: [] }>();
interface Band { b: number; on: boolean; type: string; f: number; q: number; d: number }
const { t } = useI18n(), band = ref(1), moving = ref<{ b: number; f: number; d: number } | null>(null), drawing = ref<SVGSVGElement>(), SPREAD = [80, 200, 500, 1000, 2500, 5000, 9000, 14000];
const of = (b: number, k: string) => values[`band${b}_${k}`] ?? parameters.find((p) => p.path === `band${b}_${k}`)?.default;
const X = (f: number) => (Math.log(f / 20) / Math.log(1000)) * 1000, F = (x: number) => 20 * 1000 ** (x / 1000), Y = (d: number) => 110 - d * 5, limit = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const bands = computed<Band[]>(() => SPREAD.map((spread, i) => { const b = i + 1, on = !!of(b, "enabled"), m = moving.value?.b === b ? moving.value : null; return { b, on: on || !!m, type: String(of(b, "type")), f: m?.f ?? (on || values[`band${b}_frequency`] !== undefined ? Number(of(b, "frequency")) : spread), q: Number(of(b, "q")), d: m?.d ?? Number(of(b, "gain")) }; }));
const flat = (b: Band) => /pass|notch/.test(b.type);
/** Level in dB at a frequency, after the RBJ filters at 48 kHz. */
function level(b: Band, f: number) {
  const w0 = (2 * Math.PI * b.f) / 48000, A = 10 ** (b.d / 40), c = Math.cos(w0), al = Math.sin(w0) / (2 * b.q), s = 2 * Math.sqrt(A) * al;
  const n = ({
    peak: [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A], notch: [1, -2 * c, 1, 1 + al, -2 * c, 1 - al], low_pass: [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al], high_pass: [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + al, -2 * c, 1 - al],
    low_shelf: [A * (A + 1 - (A - 1) * c + s), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - s), A + 1 + (A - 1) * c + s, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - s],
    high_shelf: [A * (A + 1 + (A - 1) * c + s), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - s), A + 1 - (A - 1) * c + s, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - s],
  } as Record<string, number[]>)[b.type];
  if (!n) return 0;
  const w = (2 * Math.PI * f) / 48000, m = (x: number, y: number, z: number) => (x + y * Math.cos(w) + z * Math.cos(2 * w)) ** 2 + (y * Math.sin(w) + z * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(Math.max(1e-9, m(n[0], n[1], n[2]) / m(n[3], n[4], n[5])));
}
const curve = computed(() => { let d = ""; for (let x = 0; x <= 1000; x += 8) d += `${d ? "L" : "M"}${x} ${limit(Y(bands.value.reduce((s, b) => s + (b.on ? level(b, F(x)) : 0), 0)), -5, 225).toFixed(1)}`; return d; });
const made = () => { const m = moving.value!, b = bands.value[m.b - 1]; return { [`band${m.b}_enabled`]: "true", [`band${m.b}_frequency`]: m.f, ...(!flat(b) && { [`band${m.b}_gain`]: m.d }) }; };
function grab(b: Band, e: PointerEvent) {
  const el = e.currentTarget as SVGElement, { clientX: x, clientY: y } = e;
  band.value = b.b;
  el.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { if (!moving.value && Math.hypot(m.clientX - x, m.clientY - y) < 3) return; const r = drawing.value!.getBoundingClientRect(); moving.value = { b: b.b, f: limit(F(((m.clientX - r.left) / r.width) * 1000), 20, 20000), d: flat(b) ? b.d : limit((110 - ((m.clientY - r.top) / r.height) * 220) / 5, -18, 18) }; emit("move", made()); };
  const end = (m: PointerEvent) => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (!moving.value) return; if (m.type === "pointerup") emit("put", made()); else emit("calm"); moving.value = null; };
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
function key(b: Band, e: KeyboardEvent) { const by = { ArrowUp: [0, 0.5], ArrowDown: [0, -0.5], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]; if (!by) { if (e.key === "Enter") band.value = b.b; return; } e.preventDefault(); e.stopPropagation(); band.value = b.b; moving.value = { b: b.b, f: limit(b.f * 2 ** (by[0] / 12), 20, 20000), d: flat(b) ? b.d : limit(b.d + by[1], -18, 18) }; emit("put", made()); moving.value = null; }
const shown = computed(() => ["enabled", "type", "frequency", "gain", "q", "slope_db_oct"].flatMap((k) => { const q = parameters.find((p) => p.path === `band${band.value}_${k}`), type = String(of(band.value, "type")); if (!q || (k === "slope_db_oct" && !/pass/.test(type)) || (k === "gain" && /pass|notch/.test(type))) return []; return [k === "gain" ? { ...q, min: -18, max: 18 } : k === "frequency" ? { ...q, min: 20, max: 20000 } : q]; }));
</script>

<template>
  <svg ref="drawing" viewBox="0 0 1000 220" class="eq" role="group" :aria-label="t('sound.eq')">
    <rect width="1000" height="220" fill="var(--e-bg)" />
    <g v-for="f in [50, 100, 200, 500, 1000, 2000, 5000, 10000]" :key="f"><path :d="`M${X(f)} 0V220`" stroke="var(--e-line)" /><text :x="X(f) + 5" y="213" fill="var(--e-text)" font-size="15">{{ f >= 1000 ? `${f / 1000}k` : f }}</text></g>
    <g v-for="d in [-12, 0, 12]" :key="d"><path :d="`M0 ${Y(d)}H1000`" :stroke="d ? 'var(--e-line)' : 'var(--e-zero)'" /><text x="5" :y="Y(d) - 5" fill="var(--e-text)" font-size="15">{{ d }} dB</text></g>
    <path :d="curve" fill="none" :stroke="color" stroke-width="3" />
    <g v-for="b in bands" :key="b.b" class="band" tabindex="0" role="button" :aria-label="`${t('sound.band', { n: b.b })}, ${human(b.f, 'hz')}, ${human(b.d, 'db')}`" :aria-pressed="band === b.b" :transform="`translate(${limit(X(b.f), 14, 986)} ${limit(flat(b) ? 110 : Y(b.d), 14, 206)})`" @pointerdown="grab(b, $event)" @keydown="key(b, $event)"><circle r="14" :fill="b.on ? (band === b.b ? 'var(--high)' : color) : 'var(--e-bg)'" :stroke="band === b.b ? 'var(--high)' : '#8a8d91'" stroke-width="2" /><text :fill="b.on ? (band === b.b ? 'var(--on)' : '#1b1c1e') : 'var(--ink)'" font-size="16" text-anchor="middle" dy="6">{{ b.b }}</text></g>
  </svg>
  <div class="ks"><b>{{ t("sound.band", { n: band }) }}</b><ParameterControl v-for="q in shown" :key="q.path" :parameter="q" :value="values[q.path] ?? q.default" :color="color" @put="emit('put', { [q.path]: $event })" @number="emit('put', { [q.path]: $event })" @move="emit('move', { [q.path]: $event })" @calm="emit('calm')" /></div>
</template>
