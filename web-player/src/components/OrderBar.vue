<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { sectionAt, spanOf } from "../core/timing.ts";
import { VIEWS, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import HelpButton from "./HelpButton.vue";
import IconButton from "./IconButton.vue";
import { said, useActions } from "./actions.ts";
import type { Icon } from "./icons.ts";

defineOptions({ inheritAttrs: false });
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), actions = useActions(), box = ref<HTMLElement>(), over = ref<number | null>(null);
const icons: Record<(typeof VIEWS)[number], Icon> = { sections: "sections", mixer: "mixer", definitions: "definitions", song: "song" };
const list = computed(() => desk.song?.sections ?? []), inLoop = (i: number) => { const l = store.state.loop, s = desk.song && spanOf(desk.song, list.value[i]); return !!l && !!s && s.from < l.to - 1e-6 && s.to > l.from + 1e-6; };
const arrange = (v: "table" | "timeline") => { desk.view = "sections"; void desk.device({ arrange: v }); };
let first = -1, moved = false;
function choose(i: number, e: MouseEvent | KeyboardEvent) {
  if (moved) return;
  if (e.shiftKey && desk.step !== null) {
    const [a, b] = [desk.step, i].sort((x, y) => x - y);
    void session.setLoop({ from: spanOf(desk.song!, list.value[a]).from, to: spanOf(desk.song!, list.value[b]).to });
    return;
  }
  desk.section = list.value[i].name;
  desk.step = i;
  void session.seek(spanOf(desk.song!, list.value[i]).from);
}
function grab(i: number, e: PointerEvent) {
  if (e.button) return;
  first = i; moved = false;
  const x = e.clientX, chip = e.currentTarget as HTMLElement;
  chip.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { if (Math.abs(m.clientX - x) < 8 && !moved) return; moved = true; const at = document.elementsFromPoint(m.clientX, m.clientY).find((o) => o instanceof HTMLElement && o.dataset.step !== undefined) as HTMLElement | undefined; over.value = at ? Number(at.dataset.step) : over.value; };
  const end = (m: PointerEvent) => {
    chip.removeEventListener("pointermove", move); chip.removeEventListener("pointerup", end); chip.removeEventListener("pointercancel", end);
    const to = over.value;
    over.value = null;
    setTimeout(() => { moved = false; });
    if (m.type === "pointerup" && moved && to !== null && to !== first) void shift(first, to);
  };
  chip.addEventListener("pointermove", move); chip.addEventListener("pointerup", end); chip.addEventListener("pointercancel", end);
}
async function shift(from: number, to: number) { if (to < 0 || to >= list.value.length) return; if (await actions.order((l) => { const n = [...l]; n.splice(to, 0, ...n.splice(from, 1)); return n; }, said("orderMoved", { n: to + 1 }))) desk.step = to; }
const again = (i: number) => actions.order((l) => [...l.slice(0, i + 1), l[i], ...l.slice(i + 1)]);
async function drop(i: number) { if (await actions.order((l) => l.filter((_, n) => n !== i), said("orderDropped", { name: list.value[i].name }))) desk.step = null; }
const menu = (i: number, at: HTMLElement) => desk.openMenu(at, [{ label: t("order.again"), run: () => void again(i) }, { label: t("order.drop"), off: list.value.length < 2, run: () => void drop(i) }]);
const keys = (i: number, e: KeyboardEvent) => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by && e.altKey) { e.preventDefault(); void shift(i, i + by); } else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); if (list.value.length > 1) void drop(i); } };
/** The section at the place, also when nothing plays. How far it is goes straight to the page. */
const current = ref(-1);
function mark(beat = session.place) {
  const song = session.state.made?.song, i = song ? sectionAt(song, beat) : -1, chip = box.value?.querySelector<HTMLElement>(`[data-step="${i}"]`);
  if (chip) { const s = spanOf(song!, song!.sections[i]); chip.style.setProperty("--p", `${((beat - s.from) / (s.to - s.from)) * 100}%`); }
  if (i === current.value) return;
  current.value = i;
  if (!moved) chip?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
let silence: (() => void)[] = [];
onMounted(() => { mark(); silence = [session.listenPlace(mark), session.listen(() => void nextTick(mark))]; });
onUnmounted(() => silence.forEach((f) => f()));
</script>

<template>
  <div class="order-room"><div class="order" v-bind="$attrs">
    <div class="seg" role="group" :aria-label="t('timeline.label')"><IconButton v-for="v in (['table', 'timeline'] as const)" :key="v" :icon="v === 'table' ? 'sections' : 'timeline'" :label="t(`timeline.${v}`)" :pressed="desk.view === 'sections' && files.device.arrange === v" :data-arrange="v" @click="arrange(v)" /></div>
    <template v-if="!desk.upright"><div class="seg" role="group" :aria-label="t('views.label')"><IconButton v-for="v in VIEWS" :key="v" :icon="icons[v]" :label="t(`views.${v}`)" :pressed="desk.view === v" :data-view="v" @click="desk.view = v" /></div><HelpButton class="wide" :of="desk.view" :name="t(`views.${desk.view}`)" /><IconButton id="dockBtn" icon="dock" :label="t(desk.dock ? 'areas.hideDock' : 'areas.showDock')" :pressed="desk.dock" @click="desk.dock = !desk.dock" />
    <span class="dim wide">{{ t("order.title") }}</span></template>
    <div ref="box" class="chips" role="group" :aria-label="t('order.title')">
      <button v-for="(s, i) in list" :key="i" type="button" class="chip" :class="{ now: current === i, drop: over === i, range: inLoop(i) }" :aria-current="current === i ? 'step' : undefined" :aria-pressed="desk.step === i" :data-step="i" :title="t('order.hint')" @pointerdown="grab(i, $event)" @click="choose(i, $event)" @keydown="keys(i, $event)">{{ s.name }}</button>
    </div>
    <IconButton v-if="desk.step !== null && list[desk.step]" id="orderMore" :class="{ tight: !desk.upright }" small icon="dots" :label="t('menu.of', { name: list[desk.step].name })" aria-haspopup="menu" @click="menu(desk.step, $event.currentTarget as HTMLElement)" />
    <template v-if="!desk.upright && desk.step !== null && list[desk.step]"><span class="bar roomy" /><button type="button" class="roomy" @click="again(desk.step)">{{ t("order.again") }}</button><button v-if="list.length > 1" type="button" class="roomy" @click="drop(desk.step)">{{ t("order.drop") }}</button></template>
  </div></div>
</template>
