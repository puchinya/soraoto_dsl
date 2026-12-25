<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { keyOf, parseChord } from "../../../engine/compiler/chords.ts";
import { session } from "../core/page.ts";
import { sectionAt } from "../core/timing.ts";
import { inTurn } from "../edit/check.ts";
import { Chords } from "../edit/chords.ts";
import { Refused } from "../edit/text.ts";
import { songSetting, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import FragmentEditor from "./FragmentEditor.vue";
import { said, useActions } from "./actions.ts";
import { harmonyIn, sectionOf } from "../edit/tree.ts";

const { t } = useI18n(), desk = useDesk(), actions = useActions(), ROOTS = ["C", "C#", "Db", "D", "Eb", "E", "F", "F#", "Gb", "G", "Ab", "A", "Bb", "B"], KINDS = ["", "m", "7", "m7", "maj7", "sus4", "sus2", "6", "m6", "9", "m9", "maj9", "add9", "dim", "m7b5", "aug"];
const bar = ref<number | null>(null), root = ref("C"), bass = ref(""), box = ref<HTMLElement>(), field = ref<HTMLInputElement>(), now = ref("");
const chords = computed(() => { try { return { it: new Chords(desk.source, desk.file, desk.section, desk.barsOf(desk.section)), reason: null }; } catch (e) { return { it: null, reason: e instanceof Refused ? e.reason : "cannot" }; } }), bars = computed(() => chords.value.it?.bars ?? []), key = computed(() => keyOf(textIn(desk.source, songSetting(desk.file, "key")?.value))), home = computed(() => chords.value.it?.home?.name.text);
const harmony = computed(() => { try { return harmonyIn(sectionOf(desk.file, desk.section)); } catch { return undefined; } });
const text = (i: number) => bars.value[i]?.items.join(" ") ?? "";
watch(() => [bar.value, desk.source, desk.section], () => { now.value = bar.value === null ? "" : text(bar.value); }, { immediate: true });
watch(() => desk.section, () => { bar.value = null; });
/** The chords that the key has. */
const fitting = computed(() => { const k = key.value; if (!k) return []; const steps = [...Array(12).keys()].filter((i) => (k.mask >> i) & 1), flat = [1, 3, 5, 8, 10].includes(k.tonic) || k.tonic === 0, names = flat ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]; if (steps.length !== 7) return []; const has = (n: number) => steps.includes(((n % 12) + 12) % 12); return steps.flatMap((s) => { const n = names[(k.tonic + s) % 12]; return has(s + 7) ? [has(s + 4) ? n : `${n}m`] : has(s + 6) ? [`${n}dim`] : []; }); });
async function set(i: number, words: string) { const wrong = words.trim().split(/\s+/).find((w) => w && w !== "~" && !w.startsWith("$") && typeof parseChord(w.replace(/:.*/, ""), key.value) === "string"); if (wrong) { session.say("error", "said.notChord", { name: wrong }); return false; } return desk.edit((s, f) => new Chords(s, f, desk.section, desk.barsOf(desk.section)).set(i, words)); }
const typed = () => { if (bar.value !== null && now.value.trim() !== text(bar.value)) void set(bar.value, now.value); };
const name = (kind: string) => `${root.value}${kind}${bass.value ? `/${bass.value}` : ""}`;
/** Adds a chord to the open bar. The chords of a bar share it. */
async function add(chord: string, instead = false) { const i = bar.value ?? 0, had = text(i); bar.value = i; await set(i, instead || !had || had === "N.C." ? chord : `${had} ${chord}`); }
async function open(i: number) { bar.value = i; await nextTick(); field.value?.focus(); }
const next = async (by: number) => { typed(); const i = Math.max(0, Math.min(bars.value.length - 1, (bar.value ?? 0) + by)); await open(i); };
async function fill(from: number) { const words = bars.value.slice(from - 4, from).map((b) => b?.items.join(" ") || "N.C."); await desk.edit((source) => inTurn(source, words.slice(0, bars.value.length - from).map((w, n) => (s, f) => new Chords(s, f, desk.section, desk.barsOf(desk.section)).set(from + n, w))), said("chordsCopied")); }
let silence = () => {};
onMounted(() => { silence = session.listenPlace((beat) => { const song = session.state.made?.song, i = song ? sectionAt(song, beat) : -1, s = song?.sections[i], n = s?.name === desk.section ? Math.floor((beat + song!.start.value - s.start.value) / desk.barSize()) : -1; box.value?.querySelectorAll("[data-bar]").forEach((b, k) => b.classList.toggle("now", k === n && session.state.mode === "playing")); }); });
onUnmounted(() => silence());
</script>

<template>
  <div class="panel chords">
    <div v-if="chords.reason" class="note"><span>{{ t("chords.elsewhere") }}</span><FragmentEditor v-if="harmony" :at="harmony" :label="t('tabs.chords')" :source="desk.source" drop /></div>
    <template v-else>
      <p v-if="home && home !== desk.section" class="note"><span>{{ t("chords.from", { section: home }) }}</span><button type="button" @click="desk.section = home">{{ t("chords.open", { section: home }) }}</button></p>
      <div ref="box" class="bars"><button v-for="(b, i) in bars" :key="i" type="button" class="cb" :class="{ none: !b, shared: (b?.shared ?? 0) > 1 }" :aria-pressed="bar === i" :aria-label="t('chords.bar', { n: i + 1, chords: b?.items.join(' ') ?? '' })" :data-bar="i" @click="open(i)" @keydown.delete.prevent.stop="set(i, '')"><small>{{ i + 1 }}</small><span v-for="(c, n) in b?.items ?? ['＋']" :key="n">{{ c }}</span></button></div>
      <div v-if="bar !== null" class="chord-edit">
        <label>{{ t("chords.write", { n: bar + 1 }) }} <input ref="field" v-model="now" autocomplete="off" autocapitalize="off" spellcheck="false" :placeholder="t('chords.example')" @change="typed" @keydown.enter.prevent="next(1)" @keydown.tab.prevent="next($event.shiftKey ? -1 : 1)" @keydown.esc.stop="bar = null" /></label>
        <button type="button" @click="set(bar, '')">{{ t("chords.clear") }}</button><button v-if="bar >= 4 && bar % 4 === 0" type="button" @click="fill(bar)">{{ t("chords.copyFour") }}</button><span class="dim">{{ t("chords.hint") }}</span>
      </div>
      <p v-else class="dim">{{ t("chords.choose") }}</p>
      <div v-if="fitting.length" class="seg words"><small class="dim">{{ t("chords.fitting") }}</small><button v-for="c in fitting" :key="c" type="button" @click="add(c)">{{ c }}</button></div>
      <div class="seg words" role="radiogroup" :aria-label="t('chords.root')"><small class="dim">{{ t("chords.root") }}</small><button v-for="r in ROOTS" :key="r" type="button" role="radio" :aria-checked="root === r" :aria-pressed="root === r" @click="root = r">{{ r }}</button></div>
      <div class="seg words"><small class="dim">{{ t("chords.kind") }}</small><button v-for="k in KINDS" :key="k" type="button" @click="add(name(k))">{{ name(k) }}</button><label>{{ t("chords.bass") }} <select v-model="bass"><option value="">{{ t("field.none") }}</option><option v-for="r in ROOTS" :key="r">{{ r }}</option></select></label></div>
    </template>
    <div class="da"><button v-if="harmony" type="button" class="red" @click="actions.dropClips([`${desk.section}/`])">{{ t("chords.remove") }}</button></div>
  </div>
</template>
