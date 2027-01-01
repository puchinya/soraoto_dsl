<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { File } from "../../../engine/compiler/ast.ts";
import { DRUMS } from "../../../engine/compiler/plan.ts";
import { eventsIn } from "../core/timing.ts";
import { inTurn } from "../edit/check.ts";
import { Drums } from "../edit/drums.ts";
import { drumMarks } from "../edit/repeats.ts";
import { Refused } from "../edit/text.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import BarTools from "./BarTools.vue";
import IconButton from "./IconButton.vue";
import RollBox, { type Seen } from "./RollBox.vue";
import { useActions } from "./actions.ts";
import { useBlocks } from "./blocks.ts";
import { hear } from "./listen.ts";
import { type Hands, hands, useOrigin } from "./origin.ts";
import { look } from "./theme.ts";

const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), actions = useActions(), origin = useOrigin(), blocks = useBlocks(), roll = ref<InstanceType<typeof RollBox>>();
/** Rows are higher for fingers, which also need larger buttons. */
const TOUCH = matchMedia("(pointer:coarse)").matches, ROW = TOUCH ? 36 : 26, LEFT = TOUCH ? 130 : 116, CELLS = ["x", "X", "g", "o", "c", "r", "f"] as const, brush = ref(files.settings.cell), zoom = ref(56), cursor = ref({ row: 0, step: 0 }), keyed = ref(false);
const bars = computed(() => desk.barsOf(desk.section)), size = computed(() => desk.barSize()), read = (source: string, file: File) => new Drums(source, file, { section: desk.section, track: desk.channel, bars: bars.value });
const grid = computed(() => { try { return { drums: read(desk.source, desk.file), reason: null }; } catch (e) { return { drums: null, reason: e instanceof Refused ? e : new Refused("cannot") }; } });
const lanes = computed(() => grid.value.drums?.lanes ?? []), steps = computed(() => grid.value.drums?.steps ?? 16), total = computed(() => steps.value * bars.value), cellWidth = computed(() => (size.value * zoom.value) / steps.value);
const bands = computed(() => (grid.value.drums ? blocks.bands(drumMarks(grid.value.drums), size.value) : []));
/** What plays without a cell of its own, such as notes of a macro. */
const played = computed(() => { const p = desk.played(); return p && desk.song ? eventsIn(desk.song, desk.channel, p.index).filter((e) => e.drum).map((e) => ({ at: e.start.value - p.start.value, drum: e.drum! })) : []; });
const heard = computed(() => (lanes.value.length ? lanes.value.map((l) => l.name) : [...new Set(played.value.map((e) => e.drum))]));
const cellAt = (row: number, step: number) => lanes.value[row]?.bars[Math.floor(step / steps.value)]?.cells[step % steps.value] ?? ".";
/** Steps that the pointer went over and that are not written yet. */
const fresh = shallowRef<{ row: number; steps: ReadonlySet<number>; cell: string } | null>(null);
const HEIGHT: Record<string, number> = { X: 1, x: 0.78, g: 0.45, o: 0.78, c: 0.78, r: 0.78, f: 0.78 };
/** Where the buttons of the lanes stand. They go with the rows, but not over the ruler. */
const heads = ref({ y: 0, top: 0, height: 0 });
function paint(c: CanvasRenderingContext2D, s: Seen) {
  if (heads.value.y !== s.y || heads.value.top !== s.top || heads.value.height !== s.height) heads.value = { y: s.y, top: s.top, height: s.height };
  const l = look.value, w = cellWidth.value, hue = desk.color(desk.channel), from = Math.max(0, Math.floor(s.x / w)), to = Math.min(total.value, Math.ceil((s.x + s.width) / w)), chosen = store.chosen;
  heard.value.forEach((name, row) => {
    const y = row * ROW;
    if (y > s.y + s.height || y + ROW < s.y) return;
    for (let i = from; i < to; i++) {
      const bar = lanes.value[row]?.bars[Math.floor(i / steps.value)], beat = Math.floor((i % steps.value) / (steps.value / size.value)), over = fresh.value?.row === row && fresh.value.steps.has(i), cell = over ? fresh.value!.cell : cellAt(row, i), copied = !!bar && (!!bar.fragment || bar.again);
      c.fillStyle = beat % 2 ? l.other : l.cell;
      c.fillRect(i * w + 1, y + 2, w - 2, ROW - 4);
      if (cell !== ".") {
        const h = (ROW - 6) * (HEIGHT[cell] ?? 0.78), at = bar && !over ? grid.value.drums!.where(name, Math.floor(i / steps.value), i % steps.value) : undefined;
        c.fillStyle = at && chosen.some((x) => x.from < at.to && x.to > at.from) ? l.high : hue;
        c.globalAlpha = copied && !over ? 0.45 : 1;
        c.fillRect(i * w + 1.5, y + ROW - 3 - h, w - 3, h);
        c.globalAlpha = 1;
        // Dashes, as in the piano roll, for a variable and for what a repeat plays again.
        if (copied && !over) { c.strokeStyle = hue; c.setLineDash([3, 2]); c.strokeRect(i * w + 2, y + ROW - 2.5 - h, w - 4, h - 1); c.setLineDash([]); }
        if (!"xXg".includes(cell)) { c.fillStyle = copied && !over ? l.ink : l.on; c.textAlign = "center"; c.font = "700 10px system-ui, sans-serif"; c.fillText(cell, i * w + w / 2, y + ROW / 2 + 2); c.textAlign = "left"; }
      }
      if (i % steps.value === 0) { c.fillStyle = l.bar; c.fillRect(i * w, y, 1, ROW); }
    }
    if (!lanes.value.length) for (const e of played.value) if (e.drum === name) { c.globalAlpha = 0.5; c.fillStyle = hue; c.fillRect(e.at * zoom.value + 1, y + 6, Math.max(3, w - 3), ROW - 12); c.globalAlpha = 1; }
  });
  if (keyed.value) { c.strokeStyle = l.high; c.lineWidth = 2; c.strokeRect(cursor.value.step * w + 1, cursor.value.row * ROW + 2, w - 2, ROW - 4); c.lineWidth = 1; }
  c.restore(); c.save(); c.beginPath(); c.rect(0, s.top, LEFT, s.height); c.clip(); c.translate(0, s.top - s.y);
  heard.value.forEach((name, row) => { c.fillStyle = l.name; c.fillRect(0, row * ROW + 1, LEFT - 1, ROW - 2); c.fillStyle = hue; c.fillRect(0, row * ROW + 1, 3, ROW - 2); c.fillStyle = l.ink; c.font = "600 11.5px system-ui, sans-serif"; c.fillText(name, 10, row * ROW + ROW / 2); });
}
watch([grid, played, fresh, cursor, keyed, zoom, look, () => store.chosen], () => roll.value?.draw(), { flush: "post" });
const edit = async (row: number, which: ReadonlySet<number>, cell: string, at?: PointerEvent) => {
  const lane = lanes.value[row], per = new Map<number, Map<number, string>>();
  for (const i of which) { const bar = Math.floor(i / steps.value); if (!per.has(bar)) per.set(bar, new Map()); per.get(bar)!.set(i % steps.value, cell); }
  const all = [...per];
  // Bars of a loop are one text. The first one that was painted counts.
  const ok = await desk.edit((source) => inTurn(source, all.map(([bar, cells]) => (s, f) => read(s, f).write(lane.name, bar, cells))), undefined, (s, f) => { const d = read(s, f); return all.flatMap(([bar, cells]) => [...cells.keys()].flatMap((i) => d.where(lane.name, bar, i) ?? [])); });
  if (!ok && at) origin.offer({ x: at.clientX, y: at.clientY }, all[0][0], lane.bars[all[0][0]]?.fragment);
  return ok;
};
function down(e: PointerEvent) {
  const s = roll.value!.spot(e), row = Math.floor(s.y / ROW), lane = heard.value[row];
  keyed.value = false;
  if (!lane) return;
  if (s.area === "names") { if (e.button) return; void hear.drum(desk.channel, lane); return; }
  if (e.button || !lanes.value.length) return;
  const first = Math.floor(s.x / cellWidth.value);
  if (first < 0 || first >= total.value) return;
  const bar = lanes.value[row].bars[Math.floor(first / steps.value)];
  if (!bar) { roll.value!.drag(e, () => {}, (_, done) => { if (done) void fill(row, first); }); return; }
  const cell = cellAt(row, first) === brush.value ? "." : brush.value;
  if (cell !== ".") void hear.drum(desk.channel, lane);
  fresh.value = { row, steps: new Set([first]), cell };
  roll.value!.drag(e, (m) => { const i = Math.floor(roll.value!.spot(m).x / cellWidth.value); if (i < 0 || i >= total.value || fresh.value!.steps.has(i) || !lanes.value[row].bars[Math.floor(i / steps.value)]) return; fresh.value = { ...fresh.value!, steps: new Set([...fresh.value!.steps, i]) }; }, async (m, done) => { const f = fresh.value!; if (done) await edit(row, f.steps, f.cell, m); fresh.value = null; });
}
/** A lane that ends early goes on with bars of silence. */
async function fill(row: number, step: number, cell: string = brush.value) { await desk.edit((s, f) => { const d = read(s, f), text = d.text(heard.value[row]), node = d.end(heard.value[row]); return text && node ? [{ from: node, to: node, text: " _ |".repeat(Math.floor(step / steps.value) + 1 - lanes.value[row].bars.filter(Boolean).length) }] : []; }) && await edit(row, new Set([step]), cell); }
function key(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || !lanes.value.length) return;
  const by = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key], c = cursor.value;
  if (by) { e.preventDefault(); e.stopPropagation(); keyed.value = true; cursor.value = { row: Math.max(0, Math.min(lanes.value.length - 1, c.row + by[0])), step: Math.max(0, Math.min(total.value - 1, c.step + by[1] * (e.shiftKey ? steps.value : 1))) }; roll.value?.reveal(cursor.value.step * cellWidth.value, cursor.value.row * ROW); }
  else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); keyed.value = true; void edit(c.row, new Set([c.step]), cellAt(c.row, c.step) === brush.value ? "." : brush.value); }
  else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); if (keyed.value) void edit(c.row, new Set([c.step]), "."); }
  else if ((CELLS as readonly string[]).includes(e.key)) { e.preventDefault(); e.stopPropagation(); brush.value = e.key; }
}
const laneEntries = (name: string) => [
  { label: t("drums.listen", { name }), icon: "listen" as const, run: () => void hear.drum(desk.channel, name) },
  { label: t("drums.removeLane", { name }), red: true, run: () => void desk.edit((a, b) => read(a, b).removeLane(name)) },
];
function menu(e: MouseEvent) {
  const s = roll.value!.spot(e), row = Math.floor(s.y / ROW), lane = lanes.value[row], bar = Math.floor(s.x / zoom.value / size.value);
  if (!lane) return;
  const at = lane.bars[bar], band = roll.value!.bandAt(e);
  if (band) { desk.openMenu(e, blocks.menu(band.mark)); return; }
  desk.openMenu(e, [
    ...laneEntries(lane.name),
    ...(s.area === "rows" && at && (at.fragment || at.shared > 1) ? [null, ...origin.entries(bar, at.fragment)] : []),
    ...(s.area === "names" ? [] : [null, ...blocks.entries(bar)]),
  ]);
}
const more = computed(() => Object.keys(DRUMS).filter((d) => !lanes.value.some((l) => l.name === d)));
async function addLane(e: Event) { const s = e.target as HTMLSelectElement, name = s.value; s.value = ""; if (name) await desk.edit((a, b) => read(a, b).addLane(name)); }
const spoken = computed(() => (keyed.value && lanes.value[cursor.value.row] ? t("drums.spoken", { name: lanes.value[cursor.value.row].name, bar: Math.floor(cursor.value.step / steps.value) + 1, step: (cursor.value.step % steps.value) + 1, cell: t(`cells.${cellAt(cursor.value.row, cursor.value.step) === "." ? "none" : cellAt(cursor.value.row, cursor.value.step)}`) }) : ""));
// Hits of a connected keyboard, by the keys that drums have in General MIDI. One step takes all that is held at once.
const stepping = ref(false), held = new Set<number>();
let turn: Promise<unknown> = Promise.resolve();
function play(pitch: number, strength: number) {
  if (!strength) { if (held.delete(pitch) && !held.size && stepping.value) { keyed.value = true; cursor.value = { ...cursor.value, step: (cursor.value.step + 1) % total.value }; roll.value?.reveal(cursor.value.step * cellWidth.value, cursor.value.row * ROW); } return; }
  const row = heard.value.findIndex((n) => DRUMS[n] === pitch), { step } = cursor.value;
  if (row < 0) return;
  held.add(pitch);
  void hear.drum(desk.channel, heard.value[row]);
  if (stepping.value && lanes.value[row]) turn = turn.then((): Promise<unknown> => (lanes.value[row]?.bars[Math.floor(step / steps.value)] ? edit(row, new Set([step]), strength > 0.85 ? "X" : strength < 0.35 ? "g" : "x") : fill(row, step, strength > 0.85 ? "X" : "x")));
}
const mine: Hands = { play,  chosen: () => 0, copy() {}, cut() {}, paste: () => false, all() {}, twice() {}, erase() {}, clear() { if (!keyed.value) return false; keyed.value = false; return true; } };
onMounted(() => { hands.now = mine; });
onUnmounted(() => { if (hands.now === mine) hands.now = null; });
</script>

<template>
  <div class="tools">
    <div class="seg words" role="group" :aria-label="t('drums.brush')"><button v-for="b in CELLS" :key="b" type="button" :aria-pressed="brush === b" :title="`${t(`cells.${b}`)} (${b})`" @click="brush = b">{{ t(`cells.${b}`) }}</button></div>
    <select v-if="grid.drums" :aria-label="t('drums.addLane')" @change="addLane"><option value="">＋ {{ t("drums.addLane") }}</option><option v-for="d in more" :key="d">{{ d }}</option></select>
    <BarTools :bar="Math.floor(cursor.step / steps)" /><IconButton v-if="files.device.midi" small icon="keys" :label="t('notes.stepping')" :pressed="stepping" @click="stepping = !stepping" />
    <span class="bar" /><IconButton small icon="less" :label="t('notes.narrow')" @click="zoom = Math.max(16, zoom / 1.3)" /><IconButton small icon="add" :label="t('notes.wide')" @click="zoom = Math.min(300, zoom * 1.3)" />
  </div>
  <div class="roll-row">
    <div v-if="grid.reason && !played.length" class="empty"><p>{{ t("clip.none", { section: desk.section, track: desk.channel }) }}</p><button type="button" class="go" @click="actions.newClip(desk.section, desk.channel, true)">{{ t("clip.make") }}</button><button type="button" @click="desk.tab = 'clip'">{{ t("clip.other") }}</button></div>
    <div v-else class="roll-side">
      <div v-if="grid.reason" class="note"><span>{{ t("notes.played", { track: desk.channel }) }}</span><button type="button" @click="desk.tab = 'clip'">{{ t("notes.howMade") }}</button></div>
      <RollBox ref="roll" :bars="bars" :size="size" :zoom="zoom" :bands="bands" :height="Math.max(1, heard.length) * ROW" :left="LEFT" :paint="paint" :label="t('drums.grid')" @down="down" @turn="zoom = $event" @band="(e, b) => desk.openMenu(e, blocks.menu(b.mark))" @contextmenu.prevent="menu" @keydown="key">
        <div v-if="lanes.length" class="lane-heads" :style="{ top: `${heads.top}px`, width: `${LEFT - 1}px`, height: `${heads.height}px` }"><div :style="{ transform: `translateY(${-heads.y}px)` }"><div v-for="l in lanes" :key="l.name" :style="{ height: `${ROW}px` }" :data-drum="l.name"><IconButton small icon="dots" :label="t('menu.of', { name: l.name })" aria-haspopup="menu" @pointerdown.stop @keydown.stop @click="desk.openMenu($event.currentTarget as HTMLElement, laneEntries(l.name))" /></div></div></div>
      </RollBox>
    </div>
  </div>
  <span class="sr" aria-live="polite">{{ spoken }}</span>
</template>
