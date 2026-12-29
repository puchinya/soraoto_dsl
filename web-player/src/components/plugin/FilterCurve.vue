<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { useI18n } from "vue-i18n";
import ParameterControl from "../ParameterControl.vue";
import SpectrumCurve from "../SpectrumCurve.vue";
import { human } from "../parameters.ts";
import { SHOWN, type Written } from "./context.ts";

/** Filters as points on their curve. `bands` has the parameters of each one, by what they set. */
const { bands: list, height } = defineProps<{ bands: Record<string, string>[]; height: number }>();
interface Band { b: number; on: boolean; type: string; f: number; q: number; d: number }
const { t } = useI18n(), s = inject(SHOWN)!, band = ref(0), moving = ref<{ b: number; f: number; d: number } | null>(null), drawing = ref<SVGSVGElement>();
const of = (b: number, k: string) => (list[b][k] === undefined ? undefined : s.params.value[list[b][k]]);
const X = (f: number) => (Math.log(f / 20) / Math.log(1000)) * 1000, F = (x: number) => 20 * 1000 ** (x / 1000), Y = (d: number) => 110 - d * 5, limit = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** A band that is off and was never set waits at a place of its own. */
const spread = (b: number) => 80 * 175 ** (list.length > 1 ? b / (list.length - 1) : 0.5);
const bands = computed<Band[]>(() => list.map((p, b) => { const on = p.enabled === undefined || !!of(b, "enabled"), m = moving.value?.b === b ? moving.value : null; return { b, on: on || !!m, type: String(of(b, "kind") ?? "peak"), f: m?.f ?? (on || s.text(p.frequency) ? Number(of(b, "frequency")) : spread(b)), q: Number(of(b, "q") ?? 0.707), d: m?.d ?? Number(of(b, "gain") ?? 0) }; }));
const flat = (b: Band) => list[b.b].gain === undefined || /pass|notch/.test(b.type), color = computed(() => s.color.value), name = (b: number) => (list[b].label === undefined ? t("sound.band", { n: b + 1 }) : s.say(list[b].label));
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
const curve = computed(() => { let d = ""; for (let x = 0; x <= 1000; x += 8) d += `${d ? "L" : "M"}${x} ${limit(Y(bands.value.reduce((sum, b) => sum + (b.on ? level(b, F(x)) : 0), 0)), -5, 225).toFixed(1)}`; return d; });
const made = (): Written => { const m = moving.value!, b = bands.value[m.b], p = list[m.b]; return { ...(p.enabled !== undefined && { [p.enabled]: "true" }), [p.frequency]: m.f, ...(!flat(b) && { [p.gain]: m.d }) }; };
function grab(b: Band, e: PointerEvent) {
  if (e.button) return;
  const el = e.currentTarget as SVGElement, { clientX: x, clientY: y } = e;
  band.value = b.b;
  el.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { if (!moving.value && Math.hypot(m.clientX - x, m.clientY - y) < 3) return; const r = drawing.value!.getBoundingClientRect(); moving.value = { b: b.b, f: limit(F(((m.clientX - r.left) / r.width) * 1000), 20, 20000), d: flat(b) ? b.d : limit((110 - ((m.clientY - r.top) / r.height) * 220) / 5, -18, 18) }; s.move(made()); };
  const end = (m: PointerEvent) => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (!moving.value) return; if (m.type === "pointerup") s.put(made()); else s.calm(); moving.value = null; };
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
function key(b: Band, e: KeyboardEvent) { const by = { ArrowUp: [0, 0.5], ArrowDown: [0, -0.5], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]; if (!by) { if (e.key === "Enter") band.value = b.b; return; } e.preventDefault(); e.stopPropagation(); band.value = b.b; moving.value = { b: b.b, f: limit(b.f * 2 ** (by[0] / 12), 20, 20000), d: flat(b) ? b.d : limit(b.d + by[1], -18, 18) }; s.put(made()); moving.value = null; }
/** The controls of the chosen band. Those that its kind does not use are not there. */
const shown = computed(() => { const p = list[band.value], b = bands.value[band.value]; return !b ? [] : ["enabled", "kind", "frequency", "gain", "q", "slope"].flatMap((k) => { if (p[k] === undefined || (k === "slope" && !/pass/.test(b.type)) || (k === "gain" && flat(b))) return []; const q = s.parameter(p[k]); return [k === "gain" ? { ...q, min: Math.max(q.min, -18), max: Math.min(q.max, 18) } : k === "frequency" ? { ...q, min: Math.max(q.min, 20), max: Math.min(q.max, 20000) } : q]; }); });
</script>

<template>
  <svg ref="drawing" viewBox="0 0 1000 220" class="eq" :style="{ maxWidth: `${(height / 220) * 1000}px` }" role="group" :aria-label="t('sound.eq')">
    <rect width="1000" height="220" fill="var(--e-bg)" />
    <g v-for="f in [50, 100, 200, 500, 1000, 2000, 5000, 10000]" :key="f"><path :d="`M${X(f)} 0V220`" stroke="var(--e-line)" /><text :x="X(f) + 5" y="213" fill="var(--e-text)" font-size="15">{{ f >= 1000 ? `${f / 1000}k` : f }}</text></g>
    <g v-for="d in [-12, 0, 12]" :key="d"><path :d="`M0 ${Y(d)}H1000`" :stroke="d ? 'var(--e-line)' : 'var(--e-zero)'" /><text x="5" :y="Y(d) - 5" fill="var(--e-text)" font-size="15">{{ d }} dB</text></g>
    <SpectrumCurve :channel="s.channel.value" :height="220" :style="{ color }" />
    <path :d="curve" fill="none" :stroke="color" stroke-width="3" />
    <g v-for="b in bands" :key="b.b" class="band" tabindex="0" role="button" :aria-label="`${name(b.b)}, ${human(b.f, 'hz')}, ${human(b.d, 'db')}`" :aria-pressed="band === b.b" :transform="`translate(${limit(X(b.f), 14, 986)} ${limit(flat(b) ? 110 : Y(b.d), 14, 206)})`" @pointerdown="grab(b, $event)" @keydown="key(b, $event)"><circle r="14" :fill="b.on ? (band === b.b ? 'var(--high)' : color) : 'var(--e-bg)'" :stroke="band === b.b ? 'var(--high)' : '#8a8d91'" stroke-width="2" /><text :fill="b.on ? (band === b.b ? 'var(--on)' : '#1b1c1e') : 'var(--ink)'" font-size="16" text-anchor="middle" dy="6">{{ b.b + 1 }}</text></g>
  </svg>
  <div class="ks"><b>{{ list[band] && name(band) }}</b><ParameterControl v-for="q in shown" :key="q.path" :parameter="q" :name="s.label(q)" :value="s.params.value[q.path]" :color="color" @put="s.put({ [q.path]: $event })" @number="s.put({ [q.path]: $event })" @move="s.move({ [q.path]: $event })" @calm="s.calm()" @contextmenu.stop.prevent="s.menu($event, q.path)" /></div>
</template>
