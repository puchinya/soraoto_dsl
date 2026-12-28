<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { sectionAt, spanOf } from "../core/timing.ts";
import { Chords } from "../edit/chords.ts";
import { chain, partIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import ChannelStrip from "./ChannelStrip.vue";
import ClipPicture from "./ClipPicture.vue";
import { cell, useActions } from "./actions.ts";
import { isAudio, useAudio } from "./audioActions.ts";
import { soundLabel } from "./sounds.ts";

const { t } = useI18n(), desk = useDesk(), store = useSession(), actions = useActions(), audio = useAudio(), box = ref<HTMLElement>(), over = ref<string | null>(null), ghost = ref<{ x: number; y: number; copy: boolean; n: number } | null>(null);
const others = computed(() => desk.channels.filter((c) => c.kind !== "track"));
const about = (name: string) => { const c = desk.song?.channels.find((x) => x.name === name), tr = desk.song?.tracks.find((x) => x.name === name); if (c && c.kind !== "track") return t(`kinds.${c.kind}`); return tr?.shared ? t("track.plays", { name: tr.channel ?? "" }) : c?.sound ? soundLabel(c.sound.preset ?? c.sound.name) : ""; };
/** A clip that the section has itself (true), that comes with another section (false), or none. */
const clips = computed(() => { const out = new Map<string, boolean>(); for (const s of desk.sections) { const [own, ...up] = chain(desk.file, s); for (const tr of desk.tracks) if (partIn(own, tr)) out.set(cell(s, tr), true); else if (up.some((u) => partIn(u, tr))) out.set(cell(s, tr), false); } return out; });
const chords = computed(() => new Map(desk.sections.map((s) => { try { const c = new Chords(desk.source, desk.file, s, desk.barsOf(s)); return [s, c.bars.some((b) => b?.items.length) ? c.bars.map((b) => b?.items.join(" ") ?? "") : []]; } catch { return [s, null]; } })));
const opened = (s: string, tr: string | null) => s === desk.section && (tr === null ? desk.tab === "chords" : desk.tab !== "chords" && desk.tab !== "section" && tr === desk.channel);

function choose(s: string, tr: string, e: MouseEvent) {
  const key = cell(s, tr);
  if (carried) return;
  if (e.shiftKey) {
    const [r1, r2] = [desk.sections.indexOf(desk.section), desk.sections.indexOf(s)].sort((a, b) => a - b), [c1, c2] = [Math.max(0, desk.tracks.indexOf(desk.channel)), desk.tracks.indexOf(tr)].sort((a, b) => a - b);
    desk.clips = new Set(desk.sections.slice(r1, r2 + 1).flatMap((x) => desk.tracks.slice(c1, c2 + 1).map((y) => cell(x, y))).filter((k) => clips.value.get(k)));
    return;
  }
  if (e.metaKey || e.ctrlKey) {
    const next = new Set(desk.clips), now = cell(desk.section, desk.channel);
    if (!next.size && clips.value.get(now)) next.add(now);
    if (!next.delete(key) && clips.value.get(key)) next.add(key);
    desk.clips = next;
    return;
  }
  desk.clips = new Set();
  if (clips.value.has(key)) desk.show({ section: s, channel: tr, tab: desk.tab === "clip" || desk.tab === "automation" ? desk.tab : audio.alone(s, tr) ? "clip" : "notes" }); else void actions.newClip(s, tr, desk.laned.get(tr), e.currentTarget as HTMLElement);
}
/** Audio files from outside of the browser. */
function dropped(s: string, tr: string, e: DragEvent) {
  over.value = null;
  const list = [...e.dataTransfer?.files ?? []].filter(isAudio);
  if (list.length) { e.preventDefault(); e.stopPropagation(); void audio.take(list, { section: s, track: tr }); }
}
let carried = false;
function grab(s: string, tr: string, e: PointerEvent) {
  const key = cell(s, tr);
  if (e.button || e.pointerType !== "mouse" || e.metaKey || e.ctrlKey || e.shiftKey || !clips.value.get(key)) return;
  const { clientX: x, clientY: y } = e, all = desk.clips.has(key) ? [...desk.clips] : [key];
  const move = (m: PointerEvent) => { if (!ghost.value && Math.hypot(m.clientX - x, m.clientY - y) < 6) return; ghost.value = { x: m.clientX, y: m.clientY, copy: m.altKey, n: all.length }; over.value = (document.elementFromPoint(m.clientX, m.clientY)?.closest("[data-clip]") as HTMLElement | null)?.dataset.clip ?? null; };
  const end = (m: PointerEvent) => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
    if (!ghost.value) return;
    const to = over.value;
    ghost.value = over.value = null;
    carried = true;
    setTimeout(() => { carried = false; });
    if (m.type === "pointerup" && to && to !== key) void actions.carryClips(all, key, to, m.altKey);
  };
  addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end);
}
/** The arrow keys go from cell to cell. */
function keys(e: KeyboardEvent) {
  const by = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key], at = (e.target as HTMLElement).dataset;
  if (!by || at.row === undefined) return;
  const next = box.value!.querySelector<HTMLElement>(`[data-row="${Number(at.row) + by[0]}"][data-column="${Number(at.column) + by[1]}"]`);
  if (next) { e.preventDefault(); next.focus(); }
}
watch(() => [desk.section, desk.view], () => nextTick(() => { const row = box.value?.querySelector<HTMLElement>(".row.on"), b = box.value; if (!row || !b) return; const top = row.offsetTop - 50, low = row.offsetTop + row.offsetHeight - b.clientHeight + 90; if (b.scrollTop > top) b.scrollTop = top; else if (b.scrollTop < low) b.scrollTop = low; }));
/** The section that plays over and over. The state is what makes it new. */
const repeating = computed(() => (store.playing && store.state.loop ? desk.sections.find((s) => actions.repeats(s)) : undefined));
let silence = () => {};
onMounted(() => {
  silence = session.listenPlace((beat) => {
    const song = session.state.made?.song, i = song && session.state.mode === "playing" ? sectionAt(song, beat) : -1, name = i < 0 ? null : song!.sections[i].name, s = i < 0 ? null : spanOf(song!, song!.sections[i]);
    box.value?.querySelectorAll<HTMLElement>("[data-section]").forEach((row) => { const now = row.dataset.section === name; row.classList.toggle("now", now); if (now) row.style.setProperty("--p", `${((beat - s!.from) / (s!.to - s!.from)) * 100}%`); });
  });
});
onUnmounted(() => silence());
</script>

<template>
  <div ref="box" class="grid" role="grid" :aria-label="t('views.sections')" :style="{ '--n': desk.tracks.length + others.length }" @keydown="keys">
    <div class="corner dim">{{ t("views.sections") }}</div>
    <button type="button" class="column" :class="{ on: desk.tab === 'chords' }" :style="{ '--c': desk.PLAIN }" @click="desk.show({ tab: 'chords' })"><b>{{ t("tabs.chords") }}</b><small>{{ t("chords.all") }}</small></button>
    <button v-for="name in [...desk.tracks, ...others.map((o) => o.name)]" :key="name" type="button" class="column" :class="{ on: name === desk.channel && !['chords', 'section'].includes(desk.tab) }" :style="{ '--c': desk.color(name) }" :data-channel="name" :title="`${name === 'master' ? t('kinds.master') : name}\n${t('track.hint')}`" @click="desk.show({ channel: name, tab: desk.tab === 'route' || desk.tab === 'track' ? desk.tab : 'sound' })" @contextmenu.prevent="actions.channelMenu(name, $event)"><b>{{ name === "master" ? t("kinds.master") : name }}</b><small>{{ about(name) }}</small></button>
    <button id="addTrack" type="button" class="add-track" :aria-label="t('track.add')" :title="t('track.add')" :disabled="!store.document" @click="actions.newTrack()"><AppIcon name="add" /></button>

    <template v-for="(name, r) in desk.sections" :key="name">
      <div class="row" :class="{ on: name === desk.section }" @contextmenu.prevent="actions.sectionMenu(name, $event)">
        <button type="button" class="repeat" :class="{ on: repeating === name }" :data-play="name" :disabled="!desk.plays.has(name) || (!store.canPlay && !store.playing)" :aria-label="t(repeating === name ? 'section.stopOf' : 'section.repeatOf', { name })" :title="t(repeating === name ? 'section.stop' : 'section.repeat')" @click="actions.playSection(name)"><AppIcon :name="repeating === name ? 'stop' : 'play'" /></button>
        <button type="button" class="name" @click="desk.show({ section: name })"><b>{{ name }}</b><small>{{ t("section.count", { n: desk.barsOf(name) }) }}{{ desk.plays.has(name) ? (desk.plays.get(name)!.length > 1 ? ` ×${desk.plays.get(name)!.length}` : "") : ` ${t("section.unplayed")}` }}</small></button>
        <button type="button" class="more" :aria-label="t('menu.of', { name })" @click="actions.sectionMenu(name, $event.currentTarget as HTMLElement)">⋯</button>
      </div>
      <button type="button" class="chord-cell" :class="{ none: !chords.get(name)?.length, on: opened(name, null) }" :aria-label="t('chords.of', { name })" :title="chords.get(name)?.join(' | ')" :data-row="r" data-column="0" @click="desk.show({ section: name, tab: 'chords' })" @contextmenu.prevent="actions.clipMenu(name, null, $event)">
        <template v-if="chords.get(name)?.length"><span v-for="(c, i) in chords.get(name)!.slice(0, 8)" :key="i">{{ c }}</span></template><template v-else>{{ chords.get(name) ? "＋" : "≡" }}</template>
      </button>
      <button v-for="(track, c) in desk.tracks" :key="track" type="button" class="clip" :class="{ none: !clips.has(cell(name, track)), from: clips.get(cell(name, track)) === false, on: opened(name, track), chosen: desk.clips.size > 1 && desk.clips.has(cell(name, track)), over: over === cell(name, track) }" :style="{ '--c': desk.color(track) }" :aria-label="t(clips.has(cell(name, track)) ? 'clip.open' : 'clip.add', { section: name, track })" :data-clip="cell(name, track)" :data-section="name" :data-row="r" :data-column="c + 1" @dragover.prevent="over = cell(name, track)" @dragleave="over = null" @drop="dropped(name, track, $event)" @pointerdown="grab(name, track, $event)" @click="choose(name, track, $event)" @contextmenu.prevent="actions.clipMenu(name, track, $event)">
        <ClipPicture v-if="clips.has(cell(name, track))" :section="name" :track="track" /><template v-else>＋</template><i class="head-line" />
      </button>
      <div class="gap" :style="{ gridColumn: `span ${others.length + 1}` }" />
    </template>
    <button id="addSection" type="button" class="add-section" :aria-label="t('section.add')" :title="t('section.add')" :disabled="!store.document" @click="actions.newSection()"><AppIcon name="add" /></button><div class="gap" style="grid-column: 2 / -1" />
    <div class="strip-head" /><div class="strip" />
    <ChannelStrip v-for="name in [...desk.tracks, ...others.map((o) => o.name)]" :key="name" :channel="name" />
    <div class="strip" />
    <div v-if="ghost" class="ghost" :style="{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }">{{ t(ghost.copy ? "clip.copying" : "clip.moving", { n: ghost.n }) }}</div>
  </div>
</template>
