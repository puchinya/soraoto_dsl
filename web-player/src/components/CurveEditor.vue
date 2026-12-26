<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type * as A from "../../../engine/compiler/ast.ts";
import type { Operation } from "../core/session.ts";
import { session } from "../core/page.ts";
import { curvesOf, removeCurve, setPoint } from "../edit/structure.ts";
import { numberText } from "../edit/settings.ts";
import { replace, textOf } from "../edit/text.ts";
import { type Automation, sectionOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import FragmentEditor from "./FragmentEditor.vue";
import IconButton from "./IconButton.vue";
import { type Movable, human, scaleOf } from "./parameters.ts";

/** The line of one value over a section. */
const { node, section, about, label } = defineProps<{ node: Automation; section: string; about?: Movable; label: string }>();
interface Spot { point: A.Point; side: "level" | "goal"; x: number; value: number; text: string; held?: true }
const { t } = useI18n(), desk = useDesk(), asText = ref(false), drawing = ref<SVGSVGElement>(), moving = ref<{ at: Set<number>; value: number } | null>(null), chosen = ref(0), H = 92;
/** Parts of the line with their places from 0 to 1, or null for one that only text can show. */
const parts = computed(() => {
  if (node.value.kind !== "curve") return null;
  const { items } = node.value, bars = desk.barsOf(section), out: { point: A.Point; from: number; to: number }[] = [], alone = items.length === 1 && items[0].kind === "tail";
  for (const [i, bar] of items.entries()) {
    if (bar.kind === "repeat" || (bar.kind === "bar" && bar.again) || bar.items.some((p) => p.kind !== "point")) return null;
    const list = bar.items as A.Point[], weights = list.map((p) => Number(p.duration?.text.slice(1) ?? 1)), sum = weights.reduce((a, b) => a + b, 0), start = alone ? 0 : i / bars, size = alone ? 1 : 1 / bars;
    if (weights.some((w) => !(w > 0))) return null;
    let at = 0;
    list.forEach((point, n) => { out.push({ point, from: start + (at / sum) * size, to: start + ((at += weights[n]) / sum) * size }); });
  }
  return out;
});
const scales: Record<string, number> = { ms: 1000, khz: 0.001 }, unitIn = (text: string) => /[a-z%]*$/i.exec(text)![0], base = (text: string) => (/^[+-]?[\d.]+[a-z%]*$/i.test(text) ? parseFloat(text) / (scales[unitIn(text)] ?? 1) : NaN);
const spots = computed<Spot[] | null>(() => {
  const out = parts.value?.flatMap(({ point, from, to }): Spot[] => { const a = textOf(desk.source, point.level), b = point.goal && textOf(desk.source, point.goal); return [{ point, side: "level", x: from, value: base(a), text: a }, b === undefined ? { point, side: "level", x: to, value: base(a), text: a, held: true } : { point, side: "goal", x: to, value: base(b), text: b }]; });
  return out?.length && out.every((s) => Number.isFinite(s.value)) ? out : null;
});
const values = computed(() => spots.value?.map((s, i) => (moving.value?.at.has(i) ? moving.value.value : s.value)) ?? []);
const range = computed(() => { const v = spots.value?.map((s) => s.value) ?? [0], low = Math.min(...v), high = Math.max(...v), pad = Math.max((high - low) * 0.6, Math.abs(high) * 0.15, 0.5); return about ? { min: Math.min(low, about.scale.min), max: Math.max(high, about.scale.max), unit: about.scale.unit } : { min: low - pad, max: high + pad, unit: "none" }; }), scale = computed(() => scaleOf(range.value));
const X = (x: number) => 14 + x * 972, Y = (v: number) => 84 - scale.value.to(v) * 76;
const textFor = (s: Spot, v: number) => numberText(v, about?.scale.unit, s.text);
const line = computed(() => values.value.map((v, i) => `${X(spots.value![i].x)},${Y(v)}`).join(" ")), words = computed(() => (spots.value ?? []).flatMap((s, i) => (i % 2 ? [] : [spots.value![i + 1].held ? human(values.value[i], range.value.unit) : `${human(values.value[i], range.value.unit)} → ${human(values.value[i + 1], range.value.unit)}`])).join(", "));
/** The points that stand at one place move together. */
function together(i: number) { const all = spots.value!, out = new Set([i]); for (const k of [i - 1, i + 1]) if (all[k] && all[k].value === all[i].value && (all[k].x === all[i].x || all[k].held || all[i].held)) out.add(k); return out; }
const find = (file: A.File) => curvesOf(sectionOf(file, section)).find((c) => c.target.text === node.target.text)!;
const operation = (at: Set<number>, value: number): Operation => () => { const seen = new Map<string, ReturnType<typeof setPoint>>(); for (const i of at) { const s = spots.value![i]; seen.set(`${s.point.from}/${s.side}`, setPoint(s.point, { [s.side]: textFor(s, value) })); } return [...seen.values()].flat(); };
function grab(e: PointerEvent) {
  const g = drawing.value!, r = g.getBoundingClientRect(), all = spots.value!, x = (e.clientX - r.left) / r.width * 1000;
  let i = 0;
  all.forEach((s, k) => { if (Math.abs(X(s.x) - x) < Math.abs(X(all[i].x) - x)) i = k; });
  chosen.value = i;
  g.setPointerCapture(e.pointerId);
  const at = together(i), y = e.clientY;
  const move = (m: PointerEvent) => { if (!moving.value && Math.abs(m.clientY - y) < 2) return; const v = scale.value.back(Math.max(0, Math.min(1, (84 - ((m.clientY - r.top) / r.height) * H) / 76))); moving.value = { at, value: v }; session.preview(operation(at, v)); };
  const end = async (m: PointerEvent) => { g.removeEventListener("pointermove", move); g.removeEventListener("pointerup", end); g.removeEventListener("pointercancel", end); const d = moving.value; if (!d) return; if (m.type === "pointerup") await desk.edit(operation(d.at, d.value)); else session.calm(); moving.value = null; };
  g.addEventListener("pointermove", move); g.addEventListener("pointerup", end); g.addEventListener("pointercancel", end);
}
function key(e: KeyboardEvent) {
  const all = spots.value, up = { ArrowUp: 0.02, ArrowDown: -0.02 }[e.key], by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!all || (!up && !by)) return;
  e.preventDefault(); e.stopPropagation();
  if (by) { chosen.value = Math.max(0, Math.min(all.length - 1, chosen.value + by)); return; }
  void desk.edit(operation(together(chosen.value), scale.value.back(Math.max(0, Math.min(1, scale.value.to(all[chosen.value].value) + up!)))));
}
const last = computed(() => parts.value?.at(-1)?.point), ease = computed(() => last.value?.ease?.text ?? "linear");
/** Splits the last line in two. */
const more = () => desk.edit(() => { const p = last.value!, a = textOf(desk.source, p.level), b = p.goal ? textOf(desk.source, p.goal) : a, mid = numberText((base(a) + base(b)) / 2, about?.scale.unit, a); return replace(p, `${a} -> ${mid}${p.duration?.text ?? ""}  ${mid} -> ${b}${p.duration?.text ?? ""}${p.ease ? ` ${p.ease.text}` : ""}`); });
const siblings = computed(() => { if (node.value.kind !== "curve") return []; const l = node.value.items.at(-1); return l && l.kind !== "repeat" ? l.items : []; });
const less = () => desk.edit(() => { const [q, p] = siblings.value.slice(-2) as A.Point[]; return [{ from: q.from, to: p.to, text: `${textOf(desk.source, q.level)} -> ${textOf(desk.source, p.goal ?? p.level)}` }]; });
const setEase = (name: string) => desk.edit(() => parts.value!.flatMap(({ point }) => (point.goal ? setPoint(point, { ease: name === "linear" ? null : name }) : [])));
</script>

<template>
  <section class="curve">
    <header><b>{{ label }}</b><span class="dim">{{ words }}</span><span class="sp" />
      <template v-if="spots && last"><button type="button" :title="t('automation.moreHint')" @click="more">＋ {{ t("automation.point") }}</button><button v-if="siblings.length > 1" type="button" @click="less">− {{ t("automation.point") }}</button>
        <select v-if="last.goal" :aria-label="t('automation.shape')" :value="ease" @change="setEase(($event.target as HTMLSelectElement).value)"><option v-for="s in ['linear', 'ease_in', 'ease_out', 'ease_in_out', 'step']" :key="s" :value="s">{{ t(`eases.${s}`) }}</option></select></template>
      <button type="button" :aria-pressed="asText" @click="asText = !asText">{{ t("automation.asText") }}</button><IconButton small icon="trash" :label="t('menu.remove', { name: label })" @click="desk.edit((s, f) => removeCurve(s, find(f)))" />
    </header>
    <FragmentEditor v-if="asText || !spots" :at="node" :label="node.target.text" :source="desk.source" />
    <svg v-if="spots" ref="drawing" :viewBox="`0 0 1000 ${H}`" preserveAspectRatio="none" tabindex="0" role="slider" :aria-label="label" :aria-valuenow="values[chosen]" :aria-valuetext="words" @pointerdown="grab" @keydown="key">
      <rect width="1000" :height="H" fill="var(--e-bg)" /><path v-for="b in desk.barsOf(section) - 1" :key="b" :d="`M${X(b / desk.barsOf(section))} 0V${H}`" stroke="var(--e-line)" vector-effect="non-scaling-stroke" />
      <polyline :points="line" fill="none" :stroke="desk.color(node.target.text.split('.')[0])" stroke-width="3" vector-effect="non-scaling-stroke" /><path v-for="(s, i) in spots" :key="i" :d="`M${X(s.x)} ${Y(values[i])}h0`" :stroke="i === chosen ? 'var(--acc)' : 'var(--high)'" stroke-width="9" stroke-linecap="round" vector-effect="non-scaling-stroke" />
    </svg>
  </section>
</template>
