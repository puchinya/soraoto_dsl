<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { notesSung } from "../core/lyrics.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import IconButton from "./IconButton.vue";
import LyricLine from "./LyricLine.vue";
import { drawEffect } from "./lyricEffects.ts";
import { useLyrics } from "./lyrics.ts";

/** The words of the whole song, large enough to sing along. */
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession();
const view = ref<HTMLElement>(), stage = ref<HTMLElement>(), flow = ref<HTMLElement>(), canvas = ref<HTMLCanvasElement>(), calm = matchMedia("(prefers-reduced-motion:reduce)");
const notes = computed(() => (desk.song ? notesSung(desk.song, desk.singer === null ? desk.singers : [desk.singer]) : []));
const behind = (beat = session.place) => { if (canvas.value && desk.song) drawEffect(canvas.value, desk.song, notes.value, beat, calm.matches); };
const { rows, at, many, go, fill } = useLyrics(stage, (beat) => behind(beat));
/** Two lines stand still while both are sung. */
const pair = computed(() => { const first = Math.max(0, at.value - (Math.max(0, at.value) % 2)); return [first, first + 1].filter((i) => rows.value[i]); });
function center(smooth = store.playing) {
  const box = flow.value, line = box?.querySelector<HTMLElement>(".now") ?? box?.querySelector<HTMLElement>("[data-wait],[data-line]");
  if (box && line) box.scrollTo({ top: line.offsetTop - (box.clientHeight - line.offsetHeight) / 2, behavior: smooth && !calm.matches ? "smooth" : "auto" });
}
const settle = () => void nextTick(() => { fill(); center(false); behind(); });
let growing = 0;
// The line grows while it comes to the middle.
watch(at, () => void nextTick(() => { center(); clearTimeout(growing); growing = window.setTimeout(() => center(), 270); }));
watch([rows, () => files.device.wordsShape, () => files.device.ruby, () => files.device.singers, () => files.device.effects], settle);

// The whole screen
const idle = ref(false);
let waiting = 0, /** Whether the browser gives the screen for this. It has not been asked when the whole app had it before. */ asked: Promise<boolean> | null = null;
function wake() { idle.value = false; clearTimeout(waiting); if (desk.only && store.playing) waiting = window.setTimeout(() => { idle.value = desk.only && store.playing && !view.value?.querySelector(".tools :focus-visible"); }, 2500); }
async function whole(on: boolean) {
  desk.only = on;
  // The space bar plays, and does not press the button again.
  if (on) view.value?.focus({ preventScroll: true });
  // Where the browser does not give the screen, the words still fill the page.
  if (on) { if (!document.fullscreenElement) asked = (async () => { try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); return true; } catch { return false; } })(); return; }
  const given = asked;
  asked = null;
  if (await given && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
}
const left = () => { if (asked && !document.fullscreenElement) { asked = null; desk.only = false; } };
function key(e: KeyboardEvent) { wake(); if (e.key === "Escape" && desk.only) { e.preventDefault(); e.stopPropagation(); void whole(false); } }
watch(() => [desk.only, store.playing], () => { wake(); settle(); });
function close() { desk.lyrics = false; void nextTick(() => document.getElementById("lyricsBtn")?.focus()); }

const size = new ResizeObserver(() => { center(false); behind(); });
onMounted(() => { settle(); size.observe(stage.value!); calm.addEventListener("change", settle); document.addEventListener("fullscreenchange", left); addEventListener("keydown", key, true); addEventListener("pointermove", wake); addEventListener("pointerdown", wake); });
onUnmounted(() => { size.disconnect(); clearTimeout(waiting); clearTimeout(growing); calm.removeEventListener("change", settle); document.removeEventListener("fullscreenchange", left); removeEventListener("keydown", key, true); removeEventListener("pointermove", wake); removeEventListener("pointerdown", wake); void whole(false); });
const pick = (e: Event) => { desk.singer = (e.target as HTMLSelectElement).value || null; };
</script>

<template>
  <section id="lyricsView" ref="view" class="lyrics-view" tabindex="-1" :class="{ only: desk.only, idle }" :aria-label="t('lyrics.title')">
    <div class="tools">
      <IconButton v-if="desk.only" small :icon="store.playing ? 'stop' : 'play'" :label="t(store.playing ? 'transport.stop' : 'transport.play')" @click="session.toggle()" />
      <div class="seg" role="group" :aria-label="t('lyrics.shape')"><IconButton small icon="list" :label="t('lyrics.flow')" :pressed="files.device.wordsShape === 'flow'" @click="desk.device({ wordsShape: 'flow' })" /><IconButton small icon="pair" :label="t('lyrics.pair')" :pressed="files.device.wordsShape === 'pair'" @click="desk.device({ wordsShape: 'pair' })" /></div>
      <label v-if="desk.singers.length > 1"><span class="wide">{{ t("lyrics.singer") }} </span><select :value="desk.singer ?? ''" :aria-label="t('lyrics.singer')" @change="pick"><option value="">{{ t("lyrics.all") }}</option><option v-for="name in desk.singers" :key="name" :value="name">{{ name }}</option></select></label>
      <button type="button" class="key" :aria-pressed="files.device.ruby" @click="desk.device({ ruby: !files.device.ruby })">{{ t("lyrics.ruby") }}</button>
      <IconButton v-if="many" small icon="tag" :label="t('lyrics.names')" :pressed="files.device.singers" @click="desk.device({ singers: !files.device.singers })" />
      <span class="sp" />
      <IconButton small icon="glitter" :label="t('lyrics.effects')" :pressed="files.device.effects" @click="desk.device({ effects: !files.device.effects })" />
      <IconButton small :icon="desk.only ? 'unfull' : 'full'" :label="t(desk.only ? 'tools.unfull' : 'tools.full')" :hint="desk.only ? 'Esc' : undefined" @click="whole(!desk.only)" />
      <IconButton v-if="!desk.only" small icon="close" :label="t('lyrics.close')" @click="close" />
    </div>
    <div ref="stage" class="words-stage" :class="{ behind: files.device.effects, many }">
      <canvas v-if="files.device.effects" ref="canvas" aria-hidden="true" />
      <div v-if="!rows.length" class="empty"><p>{{ t("lyrics.none") }}</p></div>
      <div v-else-if="files.device.wordsShape === 'flow'" ref="flow" class="words-flow"><template v-for="(row, i) in rows" :key="i"><div v-if="row.gap !== null" class="waits" :data-wait="i" role="img" :aria-label="t('lyrics.waits')"><s /><s /><s /></div><LyricLine :row="row" :index="i" :now="i === at" :many="many" @click="go(i)" /></template></div>
      <div v-else class="words-pair"><LyricLine v-for="i in pair" :key="i" :row="rows[i]" :index="i" :now="i === at" :many="many" @click="go(i)" /></div>
    </div>
  </section>
</template>
