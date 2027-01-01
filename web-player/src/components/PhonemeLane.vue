<script lang="ts">
/** What the lane of the phonemes is called among the paths of the parameters. */
export const PHONEMES = "#phonemes";
</script>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { Ratio } from "../../../engine/compiler/ratio.ts";
import type { SungPhrase } from "../../../engine/host/types.ts";
import { unreadIn } from "../core/evaluate/phonemes.ts";
import { SONG } from "../core/song.ts";
import { eventsIn, secondsAt } from "../core/timing.ts";
import type { WrittenNote } from "../edit/notes.ts";
import { even, moved, unused, withOffsets } from "../edit/phonemes.ts";
import { useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";
import IconButton from "./IconButton.vue";
import { look } from "./theme.ts";

/** The phonemes that a voice sings, over the picture of its sound, on the time of the piano roll above. */
const { notes, zoom, left, bars, size, step } = defineProps<{ notes: WrittenNote[]; zoom: number; left: number; bars: number; /** Quarter notes in a bar. */ size: Ratio; /** Of the grid. */ step: Ratio }>();
const emit = defineEmits<{ mark: [at: Ratio, attributes: string, e?: PointerEvent]; show: [x: number] }>();
const { t } = useI18n(), desk = useDesk(), store = useSession(), canvas = ref<HTMLCanvasElement>(), NAMES = 17, NEAR = 7, /** Seconds of a step of the keys, and the least that a phoneme keeps while it is dragged. */ STEP = 0.005, LEAST = 0.001;

/** A place that can move: where a phoneme begins, or where the last one before a silence ends. Times are seconds of the song. */
interface Edge { note: WrittenNote; offsets: number[]; index: number; name: string; end: boolean; base: number; at: number; low: number; high: number }
interface Part { name: string; from: number; to: number }
interface Shown { phrase: SungPhrase; fresh: boolean; parts: Part[] }
const played = computed(() => desk.played()), clock = computed(() => { const { song } = desk; return (beat: number) => (song ? secondsAt(song, beat) : beat / 2); });
/** The song as it is now has these voices. */
const current = computed(() => !!store.state.sung && store.state.sung.made === store.state.made);
const phrases = computed(() => { const p = played.value; return p ? (store.state.sung?.phrases ?? []).filter((x) => x.track === desk.channel && x.to > p.from && x.from < p.to) : []; });
/** The written note that plays at a beat of the song, and what it asks for. */
const owner = computed(() => {
  const p = played.value, { song } = desk, all = p && song ? eventsIn(song, desk.channel, p.index) : [];
  return ({ beat, pitch }: SungPhrase["notes"][number]) => {
    const near = all.filter((e) => Math.abs(e.start.value - song!.start.value - beat) < 1e-3).sort((a, b) => Math.abs((a.pitch ?? 0) - pitch) - Math.abs((b.pitch ?? 0) - pitch))[0];
    if (!near) return;
    const at = near.start.value - p!.start.value, note = notes.filter((n) => near.sources.some((s) => s.file === SONG && s.from < n.to && s.to > n.from)).sort((a, b) => Math.abs(a.at.value - at) - Math.abs(b.at.value - at))[0];
    return note && { note, offsets: (near.values.phoneme_offsets as number[] | undefined) ?? [] };
  };
});
const all = computed(() => {
  const sec = clock.value, edges: Edge[] = [], shown: Shown[] = [], extra: { note: WrittenNote; offsets: number[]; places: number[] }[] = [];
  for (const phrase of phrases.value) {
    const fresh = phrase.state === "ready" && current.value, owners = phrase.notes.map(owner.value), counts = phrase.notes.map(() => ({ n: 0, last: false })), parts: Part[] = [], first = edges.length;
    for (const p of phrase.phonemes) {
      const mine = owners[p.note], by = (i: number) => mine?.offsets[i] ?? 0, base = sec(p.baseStart), end = sec(p.baseEnd);
      // The renderer says where a phoneme is. Until it answers, the place is where the note asks for it.
      const from = fresh ? sec(p.start) : base + by(p.index), to = fresh ? sec(p.end) : p.last ? end + by(p.index + 1) : end;
      parts.push({ name: p.unread ? `?${p.phoneme}` : p.phoneme, from, to });
      // Words that were not read have nothing to move.
      if (p.unread) continue;
      if (counts[p.note]) counts[p.note] = { n: p.index + 1, last: p.last };
      if (!mine) continue;
      edges.push({ ...mine, index: p.index, name: p.phoneme, end: false, base, at: from, low: 0, high: 0 });
      if (p.last) edges.push({ ...mine, index: p.index + 1, name: p.phoneme, end: true, base: end, at: to, low: 0, high: 0 });
    }
    parts.sort((a, b) => a.from - b.from);
    if (!fresh) parts.forEach((p, i) => { const next = parts[i + 1]; if (next && next.from < sec(phrase.to) && Math.abs(next.from - p.to) < 0.5 && p.to !== next.from) p.to = Math.max(p.from, Math.min(p.to, next.from)); });
    for (const e of edges.slice(first)) { e.low = Math.max(e.base - 10, ...parts.filter((p) => p.from < e.at - 1e-9).map((p) => p.from + LEAST)); e.high = Math.min(e.base + 10, ...parts.filter((p) => p.from > e.at + 1e-9).map((p) => p.from - LEAST)); }
    if (fresh) owners.forEach((o, i) => { if (!o) return; const places = unused(o.offsets, counts[i].n, counts[i].last); if (places.length && !extra.some((x) => x.note === o.note)) extra.push({ ...o, places }); });
    shown.push({ phrase, fresh, parts });
  }
  return { edges: edges.sort((a, b) => a.at - b.at || Number(b.end) - Number(a.end)), shown, extra };
});

/** The edge that the keys move, and where a drag has it now. */
const chosen = shallowRef<{ at: Ratio; index: number } | null>(null), draft = shallowRef<{ edge: Edge; at: number } | null>(null);
const place = computed(() => { const c = chosen.value; return c ? all.value.edges.findIndex((e) => e.index === c.index && e.note.at.compare(c.at) === 0) : -1; }), now = computed(() => all.value.edges[place.value]);
const choose = (e: Edge) => { chosen.value = { at: e.note.at, index: e.index }; };
const write = (e: Edge, seconds: number, by?: PointerEvent) => emit("mark", e.note.at, withOffsets(e.note.attributes, moved(e.offsets, e.index, seconds)), by);
const shift = (e: Edge, at = e.at) => even(at - e.base);
const move = (e: Edge, at: number, by?: PointerEvent) => write(e, shift(e, Math.max(e.low, Math.min(e.high, at))), by);
const reset = (e: Edge | undefined) => { if (e && e.offsets[e.index]) write(e, 0); };
/** Takes away what no phoneme uses, one note after the other. */
function tidy() { const [x] = all.value.extra; if (x) emit("mark", x.note.at, withOffsets(x.note.attributes, x.places.reduce((o, i) => moved(o, i, 0), x.offsets))); }

const ms = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 1000))} ms`;
const spoken = computed(() => { const e = now.value; if (!e) return ""; const b = e.note.at.value; return t(e.end ? "phonemes.end" : "phonemes.start", { name: e.name, value: ms(shift(e, draft.value?.at ?? e.at)), bar: Math.floor(b / size.value) + 1, beat: +((b % size.value) + 1).toFixed(2) }); });
const says = computed(() => {
  const list = phrases.value;
  if (list.some((p) => p.state === "failed")) return t("phonemes.failed");
  const lost = unreadIn(list).join(", ");
  if (now.value) return spoken.value;
  if (lost) return t("status.unread", { words: lost });
  if (!list.length) return t(current.value ? "phonemes.none" : "phonemes.waiting");
  return list.some((p) => !p.phonemes.length && p.state === "waiting") ? t("phonemes.waiting") : all.value.edges.length ? t("phonemes.hint") : t("phonemes.none");
});

// The picture
let waiting = 0, offset = 0;
function scroll(x: number) { if (x !== offset) { offset = x; draw(); } }
function draw() { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; paint(); }); }
/** Beats of the section at some seconds of the song. Inside a drag the way is short, so a line between two close places does. */
function beatOf(seconds: number) {
  const p = played.value!, sec = clock.value;
  let low = p.from - 64, high = p.to + 64;
  for (let i = 0; i < 40; i++) { const m = (low + high) / 2; if (sec(m) < seconds) low = m; else high = m; }
  return (low + high) / 2 - p.from;
}
const xOf = (seconds: number) => beatOf(seconds) * zoom;
function paint() {
  const k = canvas.value;
  if (!k?.clientWidth) return;
  const w = k.clientWidth, h = k.clientHeight, dpr = devicePixelRatio || 1, c = k.getContext("2d")!, l = look.value, far = Math.min(bars * size.value * zoom, offset + w), hue = desk.color(desk.channel), p = played.value;
  if (k.width !== Math.round(w * dpr) || k.height !== Math.round(h * dpr)) { k.width = Math.round(w * dpr); k.height = Math.round(h * dpr); }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = l.roll; c.fillRect(0, 0, w, h); c.fillStyle = l.ruler; c.fillRect(0, 0, left - 1, h);
  c.save(); c.beginPath();
  // What sounds before the first bar stands beside it.
  const open = offset > 0 ? 0 : left;
  c.rect(left - open, 0, w - left + open, h); c.clip(); c.translate(left - offset, 0);
  const g = step.value * zoom < 5 ? 1 : step.value;
  for (let i = Math.floor(offset / zoom / g); i * g * zoom < far; i++) { const b = i * g, bar = Math.abs(b / size.value - Math.round(b / size.value)) < 1e-6, beat = Math.abs(b - Math.round(b)) < 1e-6; c.fillStyle = bar ? l.bar : beat ? l.beat : l.grid; c.fillRect(b * zoom, 0, 1, h); }
  if (p) {
    const sec = clock.value, middle = NAMES + (h - NAMES) / 2, high = (h - NAMES) / 2 - 3, d = draft.value;
    for (const { phrase, fresh, parts } of all.value.shown) {
      const { peaks } = phrase;
      if (peaks) {
        const from = sec(peaks.at), most = Math.max(0.02, peaks.values.reduce((a, b) => Math.max(a, b), 0)), x0 = Math.max(offset - open, xOf(from)), x1 = Math.min(offset + w - left, xOf(from + peaks.values.length * peaks.every));
        c.fillStyle = hue; c.globalAlpha = fresh ? 0.5 : 0.2; c.beginPath();
        for (let x = Math.floor(x0); x < x1; x++) { const a = Math.max(0, Math.floor((sec(p.from + x / zoom) - from) / peaks.every)), b = Math.max(a + 1, Math.ceil((sec(p.from + (x + 1) / zoom) - from) / peaks.every)); let v = 0; for (let i = a; i < b && i < peaks.values.length; i++) v = Math.max(v, peaks.values[i]); const y = Math.max(0.5, v / most * high); c.rect(x, middle - y, 1, 2 * y); }
        c.fill();
      }
      c.globalAlpha = fresh ? 1 : 0.55; c.font = "600 12px system-ui, sans-serif"; c.textBaseline = "middle"; c.fillStyle = l.ink;
      parts.forEach((q) => { const a = d && Math.abs(q.from - d.edge.at) < 1e-9 ? d.at : q.from, b = d && Math.abs(q.to - d.edge.at) < 1e-9 ? d.at : q.to, x = xOf(a), room = xOf(b) - x; if (x + room < offset - open || x > offset + w) return; const wide = c.measureText(q.name).width;
        // A short one has its name one line below, beside the others.
        if (wide + 6 > room) c.fillText(q.name, x + (room - wide) / 2, NAMES + NAMES / 2 + 1); else c.fillText(q.name, x + 4, NAMES / 2 + 1); });
    }
    all.value.edges.forEach((e, i) => {
      const right = xOf(d?.edge === e ? d.at : e.at), end = bars * size.value * zoom, /* The end of the section is the end of the picture. */ x = Math.round(right > end - 3 && right < end + 3 ? end - 3 : right), on = i === place.value, own = !!e.offsets[e.index];
      if (x < offset - open - 9 || x > offset + w) return;
      c.globalAlpha = own || on ? 1 : 0.7; c.fillStyle = on ? l.high : own ? hue : l.soft; c.fillRect(x - (on ? 1 : 0), 0, on ? 3 : own ? 2 : 1, h);
      // A place that was moved shows where it came from.
      if (own || d?.edge === e) { const from = xOf(e.base); c.globalAlpha = 0.8; c.strokeStyle = hue; c.lineWidth = 1; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(Math.round(from) + 0.5, NAMES); c.lineTo(Math.round(from) + 0.5, h); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; c.beginPath(); c.arc(x + 0.5, h - 5, 3.5, 0, 7); c.fill(); }
    });
    c.globalAlpha = 1;
    if (d) { const text = ms(shift(d.edge, d.at)); c.font = "11px system-ui, sans-serif"; const wide = c.measureText(text).width + 10, x = Math.min(offset + w - left - wide - 2, xOf(d.at) + 8); c.fillStyle = "#000c"; c.fillRect(x, NAMES + 2, wide, 17); c.fillStyle = "#fff"; c.fillText(text, x + 5, NAMES + 11); }
  }
  c.restore();
}

// The pointer
const spot = (e: { clientX: number }) => e.clientX - canvas.value!.getBoundingClientRect().left - left + offset;
/** The nearest edge. Of those in one place it is the later phoneme. */
function hit(x: number) { let best: Edge | undefined, far = NEAR; for (const e of all.value.edges) { const by = Math.abs(xOf(e.at) - x); if (by <= far) { far = by; best = e; } } return best; }
function down(e: PointerEvent) {
  const k = canvas.value!;
  if (e.button || draft.value || !played.value) return;
  k.focus({ preventScroll: true });
  const from = spot(e), edge = hit(from);
  if (!edge) { chosen.value = null; return; }
  choose(edge);
  const start = xOf(edge.at), sec = clock.value, p = played.value;
  const go = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId || (!draft.value && Math.abs(m.clientX - e.clientX) < 3)) return;
    const at = Math.max(edge.low, Math.min(edge.high, sec(p.from + (start + spot(m) - from) / zoom)));
    draft.value = { edge, at: edge.base + even(at - edge.base) };
  };
  const stop = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    k.removeEventListener("pointermove", go); k.removeEventListener("pointerup", stop); k.removeEventListener("pointercancel", stop);
    const d = draft.value;
    draft.value = null;
    if (d && m.type === "pointerup") move(edge, d.at, m);
  };
  try { k.setPointerCapture(e.pointerId); } catch { /* A made up event has no pointer. */ }
  k.addEventListener("pointermove", go); k.addEventListener("pointerup", stop); k.addEventListener("pointercancel", stop);
}
function menu(e: MouseEvent) {
  const edge = hit(spot(e));
  if (edge) choose(edge);
  desk.openMenu(e, [{ label: t("phonemes.reset"), keys: "Delete", off: !edge?.offsets[edge.index], run: () => reset(edge) }, { label: t("phonemes.resetNote"), off: !edge?.offsets.some((v) => v), run: () => emit("mark", edge!.note.at, withOffsets(edge!.note.attributes, [])) }]);
}
function key(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], erases = e.key === "Delete" || e.key === "Backspace", { edges } = all.value;
  if (!by && !erases) return;
  e.preventDefault(); e.stopPropagation();
  if (erases) reset(now.value);
  else if (e.shiftKey) { if (now.value) move(now.value, now.value.at + by! * STEP); }
  else if (edges.length) { const e = edges[place.value < 0 ? (by! > 0 ? 0 : edges.length - 1) : Math.max(0, Math.min(edges.length - 1, place.value + by!))]; choose(e); emit("show", xOf(e.at)); }
}
let silence = () => {};
onMounted(() => { const seen = new ResizeObserver(draw); seen.observe(canvas.value!); silence = () => seen.disconnect(); draw(); });
onUnmounted(() => { cancelAnimationFrame(waiting); silence(); });
watch(() => [desk.section, desk.channel], () => { chosen.value = null; });
watch(() => [all.value, chosen.value, draft.value, zoom, step, look.value], draw);
defineExpose({ scroll });
</script>

<template>
  <div class="lane-head"><slot /><span class="dim">{{ says }}</span><span class="sp" />
    <button v-if="all.extra.length" type="button" class="key" :title="t('phonemes.unusedHint')" @click="tidy">{{ t("phonemes.unused") }}</button>
    <IconButton v-if="all.edges.length" small icon="undo" :label="t('phonemes.reset')" hint="Delete" :disabled="!now?.offsets[now.index]" @click="reset(now)" /></div>
  <canvas ref="canvas" class="curve-lane phoneme-lane" tabindex="0" role="slider" :aria-label="t('phonemes.name')" aria-valuemin="-10000" aria-valuemax="10000" :aria-valuenow="now ? Math.round(shift(now) * 1000) : 0" :aria-valuetext="now ? spoken : says" @pointerdown="down" @dblclick="reset(hit(spot($event)))" @contextmenu.prevent="menu" @keydown="key" />
</template>
