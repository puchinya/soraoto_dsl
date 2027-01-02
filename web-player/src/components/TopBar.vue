<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { canFull, full, toggleFull } from "./fullscreen.ts";
import { beatAt, clockText, lengthOf, meterAt, placeAt, sectionAt, secondsAt, tempoAt } from "../core/timing.ts";
import { inTurn } from "../edit/check.ts";
import { heldBy, putHeld, putSong } from "../edit/settings.ts";
import { songSetting, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import LcdNumber from "./LcdNumber.vue";
import { useRecorder } from "../stores/recorder.ts";
import { useRecording } from "./recording.ts";
import { keysText, useActions } from "./actions.ts";
import { barsText, nextBar, repeatSection } from "./transport.ts";
import { KEYS_OF, METERS } from "./words.ts";

defineProps<{ source: boolean; plugins: boolean }>();
const emit = defineEmits<{ toggle: [area: "source" | "plugins"] }>();
const { t, te } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), actions = useActions(), rec = useRecorder(), { press } = useRecording(), recording = computed(() => !!store.state.recording && !store.state.recording.ended);
const bar = ref<InstanceType<typeof LcdNumber>>(), count = ref<InstanceType<typeof LcdNumber>>(), clock = ref<HTMLOutputElement>(), beat = ref(0);
// It moves many times a second, so it writes to the page itself.
let shown = "";
function show(at = session.place) {
  const song = session.state.made?.song;
  if (!song || !clock.value) return;
  // The end is in the last bar, not in one after it.
  const p = placeAt(song, Math.min(at, lengthOf(song) - 1e-3)), next = `${p.bar}.${p.beat}`;
  clock.value.textContent = clockText(secondsAt(song, at));
  if (next === shown) return;
  shown = next;
  bar.value?.show(p.bar); count.value?.show(p.beat);
  beat.value = at;
}
/** The first and the last bar. */
const bars = computed(() => (desk.song ? [placeAt(desk.song, 0).bar, placeAt(desk.song, lengthOf(desk.song) - 1e-3).bar] : [1, 1]));
function goTo(to: { bar?: number; beat?: number }) { const song = desk.song; if (song) { const p = { ...placeAt(song, session.place), ...to }; void session.seek(beatAt(song, p.bar, p.beat)); } }
/** While the song plays, it moves once, when the drag ends. */
const glide = (to: { bar?: number; beat?: number }) => { if (!store.playing) goTo(to); };
let stops: (() => void)[] = [];
onMounted(() => { show(); stops = [session.listenPlace(show), session.listen(() => { shown = ""; show(); })]; });
onUnmounted(() => stops.forEach((f) => f()));
const total = computed(() => (desk.song ? clockText(secondsAt(desk.song, lengthOf(desk.song))) : "")), meter = computed(() => (desk.song ? meterAt(desk.song, beat.value) : { numerator: 4, denominator: 4 })), meterText = computed(() => `${meter.value.numerator}/${meter.value.denominator}`), tempo = computed(() => (desk.song ? +tempoAt(desk.song, beat.value).toFixed(tempoHeld.value.off ? 1 : 2) : 120));
/** The section at the place sets some values for itself. The others are the ones of the song. */
const section = computed(() => { const song = desk.song; return song?.sections[sectionAt(song, beat.value)]?.name; });
const held = (name: "tempo" | "meter", kind: string) => { const h = heldBy(desk.file, section.value, name); return { off: !store.document || (!!h && h.value.kind !== kind), hint: h && h.value.kind !== kind ? t("lcd.formula") : h?.section === undefined ? "" : t("lcd.ofSection", { name: h.section }) }; };
const tempoHeld = computed(() => held("tempo", "number")), meterHeld = computed(() => held("meter", "fraction"));
const putTempo = (value: number) => { const at = section.value; return (s: string, f: typeof desk.file) => putHeld(s, f, at, "tempo", String(value)); };
const setMeter = (text: string) => { const at = section.value; return desk.edit((s, f) => putHeld(s, f, at, "meter", text)); };
const usual = computed(() => METERS.flat().includes(meterText.value));
/** What was refused goes back. */
const picked = (e: Event, now: string) => { const list = e.target as HTMLSelectElement, next = list.value; list.value = now; return next === now ? null : next; };
async function pickMeter(e: Event) {
  const next = picked(e, meterText.value);
  if (next === "custom") await otherMeter(); else if (next) await setMeter(next);
}
async function otherMeter() {
  const v = await desk.ask({ title: t("lcd.customTitle"), ok: t("notes.keyDo"), fields: [{ name: "beats", label: t("lcd.beats"), value: String(meter.value.numerator), kind: "number", min: 1, max: 99 }, { name: "unit", label: t("lcd.unit"), value: String(meter.value.denominator), options: ["1", "2", "4", "8", "16", "32"].map((n) => ({ value: n, label: n })) }] });
  if (v && `${v.beats}/${v.unit}` !== meterText.value) await setMeter(`${v.beats}/${v.unit}`);
}
const key = computed(() => textIn(desk.source, songSetting(desk.file, "key")?.value)), SCALES = ["major", "minor"] as const;
const keyText = (key: string) => { const [note, scale = "major"] = key.split("."); return `${note} ${te(`scales.${scale}`) ? t(`scales.${scale}`) : scale}`; }, known = computed(() => !key.value || SCALES.some((s) => KEYS_OF[s].some((n) => `${n}.${s}` === key.value)));
async function pickKey(e: Event) { const next = picked(e, key.value); if (next !== null) await desk.edit((s, f) => putSong(s, f, "key", next || null)); }
/** A finger changes them all in one dialog. Nothing changes before it is closed. */
async function askAll() {
  const song = desk.song;
  if (!song) return;
  const at = section.value, [first, last] = bars.value, now = placeAt(song, Math.min(session.place, lengthOf(song) - 1e-3)), sizes = Array.from({ length: last - first + 1 }, (_, i) => meterAt(song, beatAt(song, first + i, 1)).numerator), whole = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max;
  const was = { bar: String(now.bar), beat: String(now.beat), tempo: String(tempo.value), meter: meterText.value, key: key.value };
  const got = await desk.ask({ title: t("lcd.askTitle"), ok: t("lcd.askDo"), steps: true, fields: [
    { name: "bar", label: t("lcd.bar"), hint: `${first}–${last}`, value: was.bar, kind: "step", min: first, max: last },
    { name: "beat", label: t("lcd.beat"), hint: `1–${Math.max(...sizes)}`, value: was.beat, kind: "step", min: 1, max: Math.max(...sizes) },
    { name: "tempo", label: t("lcd.tempo"), hint: tempoHeld.value.hint, value: was.tempo, kind: "step", min: 10, max: 999, off: tempoHeld.value.off, wide: true },
    { name: "meter", label: t("lcd.meter"), hint: meterHeld.value.hint, value: was.meter, off: meterHeld.value.off, options: [...(usual.value ? [] : [was.meter]), ...METERS.flat()].map((m) => ({ value: m, label: m })).concat({ value: "custom", label: t("lcd.custom") }) },
    { name: "key", label: t("lcd.key"), value: was.key, options: [{ value: "", label: t("lcd.noKey") }, ...(known.value ? [] : [{ value: was.key, label: keyText(was.key) }]), ...SCALES.flatMap((s) => KEYS_OF[s].map((n) => ({ value: `${n}.${s}`, label: keyText(`${n}.${s}`) })))] },
  ], check: (v) => {
    const n = Number(v.tempo);
    if (!whole(v.bar, first, last)) return t("lcd.wrong", { name: t("lcd.bar"), min: first, max: last });
    const most = sizes[Number(v.bar) - first];
    if (!whole(v.beat, 1, most)) return t("lcd.wrong", { name: t("lcd.beat"), min: 1, max: most });
    return v.tempo !== was.tempo && !(v.tempo.trim() && n >= 10 && n <= 999) ? t("lcd.wrong", { name: t("lcd.tempo"), min: 10, max: 999 }) : null;
  } });
  if (!got) return;
  const edits: ((s: string, f: typeof desk.file) => ReturnType<typeof putHeld>)[] = [];
  if (got.tempo !== was.tempo) edits.push((s, f) => putHeld(s, f, at, "tempo", String(+Number(got.tempo).toFixed(2))));
  if (got.meter !== was.meter && got.meter !== "custom") edits.push((s, f) => putHeld(s, f, at, "meter", got.meter));
  if (got.key !== was.key) edits.push((s, f) => putSong(s, f, "key", got.key || null));
  // The place counts in the bars that the dialog showed.
  if (got.bar !== was.bar || got.beat !== was.beat) goTo({ bar: Number(got.bar), beat: Number(got.beat) });
  if (edits.length) await desk.edit((s) => inTurn(s, edits));
  if (got.meter === "custom") await otherMeter();
}
const loops = computed(() => (store.state.loop && desk.song ? barsText(desk.song, store.state.loop) : ""));
/** What a phone has no room for. */
const more = (at: HTMLElement) => desk.openMenu(at, [
  { label: t("tools.files"), icon: "export", run: () => actions.fileMenu(at) }, { label: t("plugins.title"), icon: "plugins", run: () => emit("toggle", "plugins") }, ...(desk.singers.length ? [{ label: t(desk.lyrics ? "lyrics.close" : "lyrics.open"), icon: "lyrics", run: () => { if (desk.lyrics) desk.lyrics = false; else desk.openLyrics(); } } as const] : []), null,
  { label: t("transport.metronome"), icon: "metronome", on: files.device.click, run: () => void desk.device({ click: !files.device.click }) }, { label: t("transport.countIn"), icon: "countIn", on: files.device.countIn, run: () => void desk.device({ countIn: !files.device.countIn }) }, null,
  ...(canFull.value ? [{ label: t(full.value ? "tools.unfull" : "tools.full"), icon: full.value ? "unfull" : "full", run: () => void toggleFull() } as const] : []), { label: t("settings.title"), icon: "settings", run: () => { desk.settings = "start"; } }, { label: t("help.title"), icon: "help", run: () => { desk.help = ""; } },
]);
const phone = computed(() => desk.upright || desk.flat), on = computed(() => store.playing || store.state.mode === "starting");
</script>

<template>
  <header class="top">
    <div class="side">
      <IconButton v-if="!files.device.explorer" icon="panel" :label="t('explorer.show')" :hint="keysText('Mod+B')" @click="desk.device({ explorer: true })" />
      <IconButton v-if="!desk.upright" id="sourceBtn" icon="source" :label="t('source.title')" :pressed="source" @click="emit('toggle', 'source')" />
    </div>
    <div class="group" role="group" :aria-label="t('edit.history')">
      <IconButton id="undoBtn" icon="undo" :label="t('edit.undo')" :hint="keysText('Mod+Z')" :disabled="!store.state.canUndo" @click="session.undo()" />
      <IconButton id="redoBtn" icon="redo" :label="t('edit.redo')" :hint="keysText('Shift+Mod+Z')" :disabled="!store.state.canRedo" @click="session.redo()" />
    </div>
    <div class="transport" role="group" :aria-label="t('keys.play')">
      <IconButton v-if="!desk.upright" id="backBtn" icon="previous" :label="t('transport.back')" @click="nextBar(-1)" />
      <IconButton v-if="!desk.upright" id="onBtn" icon="next" :label="t('transport.on')" @click="nextBar(1)" />
      <IconButton id="stopBtn" :icon="on ? 'stop' : 'first'" :label="t(on ? 'transport.stop' : 'transport.first')" :hint="on ? 'Esc' : 'Home'" @click="session.stop()" />
      <button id="playBtn" type="button" class="ic play" :class="{ on }" :disabled="!on && !store.canPlay" :aria-label="t(recording ? 'transport.stop' : on ? 'transport.again' : 'transport.play')" :title="on ? t(recording ? 'transport.stop' : 'transport.again') : `${t('transport.play')} (${t('keys.space')})`" @click="on ? session.again() : session.play()"><AppIcon name="play" /></button>
      <IconButton id="recordBtn" icon="record" :class="{ on: recording }" :label="t(recording ? 'record.stop' : 'record.start')" hint="R" :pressed="recording" :disabled="!store.document || rec.state.saving || (!on && !store.canPlay)" @click="press" />
      <IconButton id="loopBtn" icon="loop" :label="t('transport.loop')" hint="L" :pressed="!!store.state.loop" @click="repeatSection()" />
    </div>
    <div class="lcd">
      <div class="big" :inert="desk.finger"><span><LcdNumber id="bar" ref="bar" :label="t('lcd.bar')" :value="1" :min="bars[0]" :max="bars[1]" :digits="3" @move="glide({ bar: $event })" @change="goTo({ bar: $event })" /><small>{{ t("lcd.bar") }}</small></span><span><LcdNumber id="beat" ref="count" :label="t('lcd.beat')" :value="1" :min="1" :max="meter.numerator" @move="glide({ beat: $event })" @change="goTo({ beat: $event })" /><small>{{ t("lcd.beat") }}</small></span></div>
      <div class="time" style="--w: 5ch"><output ref="clock" class="num">0:00</output><small>{{ total }}</small></div>
      <div class="tempo" :inert="desk.finger"><LcdNumber id="tempo" :label="t('lcd.tempo')" :value="tempo" :min="10" :max="999" :step="3" :fraction="2" :off="tempoHeld.off" :hint="tempoHeld.hint" @move="session.preview(putTempo($event))" @change="desk.edit(putTempo($event))" @calm="session.calm()" /><small>{{ t("lcd.tempo") }}</small></div>
      <div class="two" :inert="desk.finger">
        <select id="meter" :value="meterText" :aria-label="t('lcd.meter')" :title="meterHeld.hint || t('lcd.meter')" :disabled="meterHeld.off" @change="pickMeter"><template v-for="(group, i) in METERS" :key="i"><option v-for="m in group" :key="m">{{ m }}</option><hr /></template><option v-if="!usual">{{ meterText }}</option><option value="custom">{{ t("lcd.custom") }}</option></select>
        <select id="key" :value="key" :aria-label="t('lcd.key')" :title="t('lcd.key')" :disabled="!store.document" @change="pickKey"><option value="">{{ t("lcd.noKey") }}</option><option v-if="!known" :value="key">{{ keyText(key) }}</option><template v-for="s in SCALES" :key="s"><hr /><option v-for="n in KEYS_OF[s]" :key="n" :value="`${n}.${s}`">{{ keyText(`${n}.${s}`) }}</option></template></select>
      </div>
      <button v-if="desk.finger" id="lcdBtn" type="button" aria-haspopup="dialog" :aria-label="t('lcd.askAll', { tempo, meter: meterText, key: key ? keyText(key) : t('lcd.noKey') })" :disabled="!desk.song" @click="askAll" />
    </div>
    <div v-if="!phone" class="transport aids" role="group" :aria-label="t('lcd.aids')">
      <IconButton icon="metronome" :label="t('transport.metronome')" hint="K" :pressed="files.device.click" @click="desk.device({ click: !files.device.click })" />
      <IconButton icon="countIn" :label="t('transport.countIn')" :pressed="files.device.countIn" @click="desk.device({ countIn: !files.device.countIn })" />
    </div>
    <div v-if="phone" class="side right"><IconButton id="moreBtn" icon="dots" :label="t('tools.more')" aria-haspopup="menu" @click="more($event.currentTarget as HTMLElement)" /></div>
    <div v-else class="side right">
      <span class="loops" :title="loops">{{ loops }}</span>
      <IconButton icon="export" :label="t('tools.files')" @click="actions.fileMenu($event.currentTarget as HTMLElement)" />
      <IconButton icon="settings" :label="t('settings.title')" :hint="keysText('Mod+,')" @click="desk.settings = 'start'" />
      <IconButton v-if="canFull" id="fullBtn" :icon="full ? 'unfull' : 'full'" :label="t(full ? 'tools.unfull' : 'tools.full')" :pressed="full" @click="toggleFull()" />
      <IconButton id="helpBtn" icon="help" :label="t('help.title')" :pressed="desk.help !== null" @click="desk.help = desk.help === null ? '' : null" />
      <IconButton id="pluginsBtn" icon="plugins" :label="t('plugins.title')" :pressed="plugins" @click="emit('toggle', 'plugins')" />
    </div>
  </header>
</template>
