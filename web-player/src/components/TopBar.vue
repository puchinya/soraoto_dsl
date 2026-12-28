<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { clockText, lengthOf, meterAt, placeAt, sectionAt, secondsAt, spanOf, tempoAt } from "../core/timing.ts";
import { putSong } from "../edit/settings.ts";
import { songSetting } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { keysText, said, useActions } from "./actions.ts";
import { barsText, nextSection, repeatSection } from "./transport.ts";

defineProps<{ source: boolean; plugins: boolean }>();
const emit = defineEmits<{ toggle: [area: "source" | "plugins"] }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), actions = useActions();
const place = ref<HTMLOutputElement>(), clock = ref<HTMLOutputElement>(), where = ref<HTMLOutputElement>(), beat = ref(0);
// It moves many times a second, so it writes to the page itself.
let shown = "";
function show(at = session.place) {
  const song = session.state.made?.song;
  if (!song || !place.value) return;
  const p = placeAt(song, at), next = `${p.bar}.${p.beat}`;
  clock.value!.textContent = clockText(secondsAt(song, at));
  if (next === shown) return;
  shown = next;
  place.value.textContent = next;
  // A long name is cut, and the pointer shows all of it.
  where.value!.textContent = where.value!.title = song.sections[sectionAt(song, at)]?.name ?? "–";
  beat.value = at;
}
let stops: (() => void)[] = [];
onMounted(() => { show(); stops = [session.listenPlace(show), session.listen(() => { shown = ""; show(); })]; });
onUnmounted(() => stops.forEach((f) => f()));
const total = computed(() => (desk.song ? clockText(secondsAt(desk.song, lengthOf(desk.song))) : "")), meter = computed(() => { const m = desk.song && meterAt(desk.song, beat.value); return m ? `${m.numerator}/${m.denominator}` : ""; }), key = computed(() => songSetting(desk.file, "key")?.value), keyText = computed(() => (key.value ? desk.source.slice(key.value.from, key.value.to).replace(".", " ") : "–"));
/** The tempo as it is written, or the one that plays where a formula or a section sets it. */
const written = computed(() => { const v = songSetting(desk.file, "tempo")?.value; return v === undefined || v.kind === "number"; }), tempo = computed(() => (desk.song ? +tempoAt(desk.song, beat.value).toFixed(1) : 120));
async function setTempo(e: Event) {
  const input = e.target as HTMLInputElement, value = Number(input.value);
  if (value >= 10 && value <= 999 && value !== tempo.value) await desk.edit((s, f) => putSong(s, f, "tempo", String(+value.toFixed(2))));
  input.value = String(tempo.value);
}
const loops = computed(() => (store.state.loop && desk.song ? barsText(desk.song, store.state.loop) : ""));
const on = computed(() => store.playing || store.state.mode === "starting");
</script>

<template>
  <header class="top">
    <div class="side">
      <IconButton v-if="!files.device.explorer" icon="panel" :label="t('explorer.show')" :hint="keysText('Mod+B')" @click="desk.device({ explorer: true })" />
      <IconButton id="sourceBtn" icon="source" :label="t('source.title')" :pressed="source" @click="emit('toggle', 'source')" />
    </div>
    <div class="group" role="group" :aria-label="t('edit.history')">
      <IconButton id="undoBtn" icon="undo" :label="t('edit.undo')" :hint="keysText('Mod+Z')" :disabled="!store.state.canUndo" @click="session.undo()" />
      <IconButton id="redoBtn" icon="redo" :label="t('edit.redo')" :hint="keysText('Shift+Mod+Z')" :disabled="!store.state.canRedo" @click="session.redo()" />
    </div>
    <div class="transport" role="group" :aria-label="t('transport.play')">
      <IconButton class="wide jump" icon="first" :label="t('transport.first')" hint="Home" @click="session.seek(0)" />
      <IconButton class="wide jump" icon="previous" :label="t('transport.previous')" hint="[" @click="nextSection(-1)" />
      <button id="playBtn" type="button" class="ic play" :class="{ on }" :disabled="!on && !store.canPlay" :aria-label="t(on ? 'transport.pause' : 'transport.play')" :title="`${t(on ? 'transport.pause' : 'transport.play')} (${t('keys.space')})`" @click="session.toggle()"><AppIcon :name="on ? 'pause' : 'play'" /></button>
      <IconButton id="stopBtn" icon="stop" :label="t('transport.stop')" hint="Esc" @click="session.stop()" />
      <IconButton class="wide jump" icon="next" :label="t('transport.next')" hint="]" @click="nextSection(1)" />
      <IconButton id="loopBtn" icon="loop" :label="t('transport.loop')" hint="L" :pressed="!!store.state.loop" @click="repeatSection()" />
      <IconButton class="wide" icon="metronome" :label="t('transport.metronome')" hint="K" :pressed="files.device.click" @click="desk.device({ click: !files.device.click })" />
      <IconButton class="wide" icon="countIn" :label="t('transport.countIn')" :pressed="files.device.countIn" @click="desk.device({ countIn: !files.device.countIn })" />
    </div>
    <div class="lcd">
      <div class="big" style="--w: 6ch"><output ref="place" class="num">1.1</output><small>{{ t("lcd.place") }}</small></div>
      <div style="--w: 5ch"><output ref="clock" class="num">0:00</output><small>{{ total }}</small></div>
      <div class="wide" style="--w: 9ch"><output ref="where">–</output><small>{{ t("lcd.section") }}</small></div>
      <label style="--w: 56px" :title="written ? '' : t('lcd.formula')"><input id="tempo" class="num" type="number" min="10" max="999" step="1" inputmode="decimal" :value="tempo" :disabled="!written || !store.document" @change="setTempo" @keydown.enter="($event.target as HTMLInputElement).blur()" /><small>{{ t("lcd.tempo") }}</small></label>
      <button type="button" class="wide" style="--w: 5ch" :title="t('views.song')" @click="desk.view = 'song'"><output class="num">{{ meter }}</output><small>{{ t("lcd.meter") }}</small></button>
      <button type="button" class="wide" style="--w: 9ch" :title="t('views.song')" @click="desk.view = 'song'"><output :title="keyText">{{ keyText }}</output><small>{{ t("lcd.key") }}</small></button>
    </div>
    <div class="side right">
      <span class="wide narrowless loops" :title="loops">{{ loops }}</span>
      <IconButton icon="export" :label="t('tools.files')" @click="actions.fileMenu($event.currentTarget as HTMLElement)" />
      <IconButton icon="settings" :label="t('settings.title')" :hint="keysText('Mod+,')" @click="desk.settings = 'start'" />
      <IconButton id="helpBtn" icon="help" :label="t('help.title')" :pressed="desk.help !== null" @click="desk.help = desk.help === null ? '' : null" />
      <IconButton id="pluginsBtn" icon="plugins" :label="t('plugins.title')" :pressed="plugins" @click="emit('toggle', 'plugins')" />
    </div>
  </header>
</template>
