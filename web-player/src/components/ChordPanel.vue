<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import { keyOf, parseChord } from "../../../engine/compiler/chords.ts";
import { session } from "../core/page.ts";
import { sectionAt } from "../core/timing.ts";
import { inTurn } from "../edit/check.ts";
import { Chords } from "../edit/chords.ts";
import { Refused } from "../edit/text.ts";
import { songSetting, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import FragmentEditor from "./FragmentEditor.vue";
import IconButton from "./IconButton.vue";
import { said, useActions } from "./actions.ts";
import { hear } from "./listen.ts";
import { KIND_KEYS, makerOf } from "../edit/accompany.ts";
import { useOwnMakers } from "./ownMakers.ts";
import { soundLabel } from "./sounds.ts";
import { chain, harmonyIn, letOf, partIn, sectionOf } from "../edit/tree.ts";

const { t } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), ROOTS = ["C", "C#", "Db", "D", "Eb", "E", "F", "F#", "Gb", "G", "Ab", "A", "Bb", "B"], KINDS = ["", "m", "7", "m7", "maj7", "sus4", "sus2", "6", "m6", "9", "m9", "maj9", "add9", "dim", "m7b5", "aug"];
const { bar } = storeToRefs(desk), root = ref("C"), bass = ref(""), box = ref<HTMLElement>(), field = ref<HTMLInputElement>(), now = ref("");
const chords = computed(() => { try { return { it: new Chords(desk.source, desk.file, desk.section, desk.barsOf(desk.section)), reason: null }; } catch (e) { return { it: null, reason: e instanceof Refused ? e.reason : "cannot" }; } }), bars = computed(() => chords.value.it?.bars ?? []), key = computed(() => keyOf(textIn(desk.source, songSetting(desk.file, "key")?.value))), home = computed(() => chords.value.it?.home?.name.text);
const harmony = computed(() => { try { return harmonyIn(sectionOf(desk.file, desk.section)); } catch { return undefined; } });
const text = (i: number) => bars.value[i]?.items.join(" ") ?? "";
watch(() => [bar.value, desk.source, desk.section], () => { now.value = bar.value === null ? "" : text(bar.value); }, { immediate: true });
watch(() => desk.section, () => { bar.value = null; if (sounds.value) hear.stop(); });
/** The chord of the open bar that the buttons replace, or the place after the last one. */
const part = ref(0);
watch(bar, () => { part.value = 0; }, { flush: "sync" });
/** The chords of the section sound. */
const sounds = ref(false);
const size = () => ({ bars: bars.value.length, size: desk.barSize() });
const mark = (n: number) => box.value?.querySelectorAll("[data-bar]").forEach((b, k) => b.classList.toggle("now", k === n));
function listen() { if (sounds.value) { hear.stop(); return; } hear.chords(desk.section, desk.chordVoice, size(), (beat) => { sounds.value = beat !== null; mark(beat === null ? -1 : Math.floor(beat / desk.barSize() + 1e-6)); }); }
/** Opens a bar and lets it sound. One that goes on with the chord before sounds like that one. */
function press(i: number) { void open(i); let from = i; while (from && bars.value[from]?.items.join() === "~") from--; if (bars.value[from]?.items.some((c) => c !== "N.C." && c !== "~")) hear.bar(desk.section, desk.chordVoice, size(), from); }
function pick(i: number) { part.value = i; hear.chord(parts.value[i].text, desk.chordVoice); }
/** The chords that the key has. */
const fitting = computed(() => { const k = key.value; if (!k) return []; const steps = [...Array(12).keys()].filter((i) => (k.mask >> i) & 1), flat = [1, 3, 5, 8, 10].includes(k.tonic) || k.tonic === 0, names = flat ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]; if (steps.length !== 7) return []; const has = (n: number) => steps.includes(((n % 12) + 12) % 12); return steps.flatMap((s) => { const n = names[(k.tonic + s) % 12]; return has(s + 7) ? [has(s + 4) ? n : `${n}m`] : has(s + 6) ? [`${n}dim`] : []; }); });
async function set(i: number, words: string) { const wrong = words.trim().split(/\s+/).find((w) => w && w !== "~" && !w.startsWith("$") && typeof parseChord(w.replace(/:.*/, ""), key.value) === "string"); if (wrong) { session.say("error", "said.notChord", { name: wrong }); return false; } return desk.edit((s, f) => new Chords(s, f, desk.section, desk.barsOf(desk.section)).set(i, words)); }
const typed = () => { if (bar.value !== null && now.value.trim() !== text(bar.value)) void set(bar.value, now.value); };
const name = (kind: string) => `${root.value}${kind}${bass.value ? `/${bass.value}` : ""}`;
/** Puts a chord where the chosen one of the open bar is, or after the last one. Then the chords of the bar share it. */
async function add(chord: string) {
  const i = bar.value ?? 0;
  if (bar.value === null) bar.value = i;
  const list = parts.value, at = Math.min(part.value, list.length);
  hear.chord(chord, desk.chordVoice);
  if (!list.length || list[0].text === "N.C.") await set(i, chord); else if (at < list.length) await put(list.map((p, k) => (k === at ? { ...p, text: chord } : p))); else await set(i, [...list.map((p) => p.text), chord].join(" "));
}
async function open(i: number) { bar.value = i; await nextTick(); field.value?.focus(); }
const next = async (by: number) => { typed(); const i = Math.max(0, Math.min(bars.value.length - 1, (bar.value ?? 0) + by)); await open(i); };
async function fill(from: number) { const words = bars.value.slice(from - 4, from).map((b) => b?.items.join(" ") || "N.C."); await desk.edit((source) => inTurn(source, words.slice(0, bars.value.length - from).map((w, n) => (s, f) => new Chords(s, f, desk.section, desk.barsOf(desk.section)).set(from + n, w))), said("chordsCopied")); }
let silence = () => {};
onMounted(() => { silence = session.listenPlace((beat) => { const song = session.state.made?.song, i = song ? sectionAt(song, beat) : -1, s = song?.sections[i], n = s?.name === desk.section ? Math.floor((beat + song!.start.value - s.start.value) / desk.barSize()) : -1; box.value?.querySelectorAll("[data-bar]").forEach((b, k) => b.classList.toggle("now", k === n && session.state.mode === "playing")); }); });
onUnmounted(() => { silence(); if (sounds.value) hear.stop(); bar.value = null; });
/** The chords of the open bar with their beats, when they fill it in whole ones. */
const beats = computed(() => desk.barSize()), /** As many chords as a bar takes here. */ most = computed(() => Math.min(4, beats.value)), parts = computed(() => {
  const words = bar.value === null ? [] : bars.value[bar.value]?.items ?? [], read = words.map((w) => /^([^:@$]+)(?::(\d+))?$/.exec(w)), n = words.length, size = beats.value;
  if (!n || !Number.isInteger(size) || n > size || read.some((r) => !r)) return [];
  const own = read.some((r) => r![2]), out = read.map((r, i) => ({ text: r![1], beats: own ? Number(r![2] ?? 1) : Math.floor(size / n) + (i < size % n ? 1 : 0) }));
  return out.reduce((s, p) => s + p.beats, 0) === size ? out : [];
});
const put = (list: { text: string; beats: number }[]) => set(bar.value!, list.every((p) => p.beats === list[0].beats) ? list.map((p) => p.text).join(" ") : list.map((p) => `${p.text}:${p.beats}`).join(" "));
/** The chord after it gives or takes the beat, or the one before the last. */
const other = (i: number) => (i + 1 < parts.value.length ? i + 1 : i - 1);
function lengthen(i: number, by: 1 | -1) { void put(parts.value.map((p, k) => ({ ...p, beats: p.beats + (k === i ? by : k === other(i) ? -by : 0) }))); }
function drop(i: number) { const list = parts.value; part.value = Math.max(0, Math.min(part.value, list.length - 2)); if (list.length < 2) void set(bar.value!, ""); else void put(list.flatMap((p, k) => (k === i ? [] : [{ ...p, beats: p.beats + (k === other(i) ? list[i].beats : 0) }]))); }
/** The tracks whose sound comes from these chords, also through the section it is based on and through variables. */
const own = useOwnMakers(), makers = computed(() => {
  const all = (() => { try { return chain(desk.file, desk.section); } catch { return []; } })();
  const reads = (text: string, depth = 0): boolean => /\bchords\b|(?<![\p{L}$_.])(root|third|fifth|seventh|ninth|bass|chord)(-?\d+)?(?![\p{L}\d_(])/u.test(text) || (depth < 8 && [...text.matchAll(/\$([\p{L}_][\p{L}\d_]*)/gu)].some((m) => { const l = letOf(desk.file, all, m[1]); return !!l && reads(textIn(desk.source, l.value), depth + 1); }));
  return (desk.song?.tracks ?? []).map((x) => x.name).filter((name) => { const p = all.map((x) => partIn(x, name)).find(Boolean); return !!p && reads(textIn(desk.source, p.value)); }).map((name) => { const { stages } = all.map((x) => partIn(x, name)).find(Boolean)!, names = own.value.map((c) => c.kind), kind = makerOf(desk.source, stages, names)?.kind; return { name, by: kind && KIND_KEYS.includes(kind) ? t(`played.${kind}`) : stages[0]?.name.text ?? "" }; });
});
</script>

<template>
  <div class="panel chords">
    <div v-if="chords.reason" class="note"><span>{{ t("chords.elsewhere") }}</span><FragmentEditor v-if="harmony" :at="harmony" :label="t('tabs.chords')" :source="desk.source" drop /></div>
    <template v-else>
      <p v-if="home && home !== desk.section" class="note"><span>{{ t("chords.from", { section: home }) }}</span><button type="button" @click="desk.section = home">{{ t("chords.open", { section: home }) }}</button></p>
      <div class="heard">
        <div><button id="hearChords" type="button" :disabled="!desk.harmonized.has(desk.section)" @click="listen"><AppIcon :name="sounds ? 'stop' : 'listen'" />{{ t(sounds ? "chords.stop" : "chords.listen") }}</button>
          <label>{{ t("chords.heardWith") }} <select id="chordTrack" :value="desk.chordTrack ?? ''" @change="desk.hearChordsWith(($event.target as HTMLSelectElement).value || null)"><option value="">{{ t("chords.appSound", { sound: soundLabel(files.device.chordSound) }) }}</option><optgroup v-if="desk.noted.length" :label="t('chords.ownTracks')"><option v-for="x in desk.noted" :key="x" :value="x">{{ x }}</option></optgroup></select></label></div>
        <div class="makers"><small>{{ t("chords.makers") }}</small><button v-for="m in makers" :key="m.name" type="button" :style="{ '--c': desk.color(m.name) }" @click="desk.show({ channel: m.name, tab: 'notes' })"><i />{{ m.name }}<small>{{ m.by }}</small></button>
          <button id="accompany" type="button" :class="{ go: !makers.length }" :disabled="!desk.harmonized.has(desk.section)" :title="desk.harmonized.has(desk.section) ? undefined : t('clip.noChords')" @click="desk.accompany = { section: desk.section }"><AppIcon name="add" />{{ t(makers.length ? "chords.addMaker" : "chords.make") }}</button></div>
      </div>
      <div ref="box" class="bars"><button v-for="(b, i) in bars" :key="i" type="button" class="cb" :class="{ none: !b, shared: (b?.shared ?? 0) > 1 }" :aria-pressed="bar === i" :aria-label="t('chords.bar', { n: i + 1, chords: b?.items.join(' ') ?? '' })" :data-bar="i" @click="press(i)" @keydown.delete.prevent.stop="set(i, '')"><small>{{ i + 1 }}</small><span v-for="(c, n) in b?.items ?? ['＋']" :key="n">{{ c }}</span></button></div>
      <div v-if="bar !== null" class="chord-edit">
        <label>{{ t("chords.write", { n: bar + 1 }) }} <input ref="field" v-model="now" autocomplete="off" autocapitalize="off" spellcheck="false" :placeholder="t('chords.example')" @change="typed" @keydown.enter.prevent="next(1)" @keydown.tab.prevent="next($event.shiftKey ? -1 : 1)" @keydown.esc.stop="bar = null" /></label>
        <button type="button" @click="set(bar, '')">{{ t("chords.clear") }}</button><button v-if="bar >= 4 && bar % 4 === 0" type="button" @click="fill(bar)">{{ t("chords.copyFour") }}</button><button type="button" :disabled="!bar" @click="set(bar, '~')">{{ t("chords.goOn") }}</button><span class="dim">{{ t("chords.hint") }}</span>
        <div v-if="parts.length" class="lengths"><div v-for="(p, i) in parts" :key="i" :class="{ on: part === i }" :style="{ flexGrow: p.beats }"><button type="button" class="chord-name" :aria-pressed="part === i" @click="pick(i)">{{ p.text }}</button><small>{{ t("chords.beats", { n: p.beats }) }}</small><span><IconButton small icon="less" :label="t('chords.shorter', { name: p.text })" :disabled="parts.length < 2 || p.beats < 2" @click="lengthen(i, -1)" /><IconButton small icon="add" :label="t('chords.longer', { name: p.text })" :disabled="parts.length < 2 || parts[other(i)].beats < 2" @click="lengthen(i, 1)" /><IconButton small icon="close" :label="t('menu.remove', { name: p.text })" @click="drop(i)" /></span></div><button v-if="parts.length < most" type="button" class="another" :aria-pressed="part === parts.length" @click="part = parts.length"><AppIcon name="add" />{{ t("chords.another") }}</button></div>
      </div>
      <p v-else class="dim">{{ t("chords.choose") }}</p>
      <div v-if="fitting.length" class="seg words"><small class="dim">{{ t("chords.fitting") }}</small><button v-for="c in fitting" :key="c" type="button" @click="add(c)">{{ c }}</button></div>
      <div class="seg words" role="radiogroup" :aria-label="t('chords.root')"><small class="dim">{{ t("chords.root") }}</small><button v-for="r in ROOTS" :key="r" type="button" role="radio" :aria-checked="root === r" :aria-pressed="root === r" @click="root = r">{{ r }}</button></div>
      <div class="seg words"><small class="dim">{{ t("chords.kind") }}</small><button v-for="k in KINDS" :key="k" type="button" @click="add(name(k))">{{ name(k) }}</button><label>{{ t("chords.bass") }} <select v-model="bass"><option value="">{{ t("field.none") }}</option><option v-for="r in ROOTS" :key="r">{{ r }}</option></select></label></div>
    </template>
    <div class="da"><button v-if="harmony" type="button" class="red" @click="actions.dropClips([`${desk.section}/`])">{{ t("chords.remove") }}</button></div>
  </div>
</template>
