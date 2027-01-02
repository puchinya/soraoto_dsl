<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { tempoAt } from "../core/timing.ts";
import { tempoFrom, usedOf, valueIn } from "../edit/audio.ts";
import { type Setting, lasts } from "../edit/clips.ts";
import { barAt } from "../edit/ground.ts";
import { textOf } from "../edit/text.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import FormField from "./FormField.vue";
import IconButton from "./IconButton.vue";
import type { Block } from "./clipDrawing.ts";

/** What the chosen clips say, for all of them at once. Folded, only the button that opens it is left. */
const { clips, gain, inRange, mark } = defineProps<{ /** There is no clip yet, which tells how to place one. */ none: boolean;  /** Where the chosen marker is. */ mark: string | null; clips: readonly Block[]; /** Decibels, or null for several. */ gain: number | null; /** Whether gain, mute and reverse change a chosen range only. */ inRange: boolean }>();
const emit = defineEmits<{
  set: [settings: Setting[]]; place: [text: string]; length: [text: string | null]; loop: [text: string | null]; turn: [what: "mute" | "reverse"]; mark: [text: string | null];
  /** While the slider moves, and at the end of it. */ gain: [db: number, done: boolean];
}>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), open = computed(() => files.settings.details), one = computed(() => (clips.length === 1 ? clips[0] : null)), more = ref(false);
const said = (b: Block, path: string) => { const v = valueIn(b.clip, path); return v ? textOf(desk.source, v) : ""; }, same = (f: (b: Block) => string) => { const all = new Set(clips.map(f)); return all.size === 1 ? [...all][0] : ""; }, value = (path: string) => same((b) => said(b, path));
/** What an empty field shows: the usual value, or a dash when the clips differ. */
const hint = (path: string, usual: string) => (new Set(clips.map((b) => said(b, path))).size > 1 ? "—" : usual);
/** A number alone gets the unit that belongs there. */
const plain = (text: string | null, unit: string) => (text && /^[+-]?[\d.]+$/.test(text) ? text + unit : text), set = (path: string, text: string | null, unit = "") => emit("set", [[path, plain(text, unit)]]);
const rowOf = (b: Block) => files.open.song && files.shelf.assets.find((a) => a.song === files.open.song!.id && a.path === b.clip.file.value.normalize("NFC")), whole = (b: Block) => { const r = rowOf(b); return r ? `${+(r.frames / r.sampleRate).toFixed(3)}s` : ""; };
const curves = computed(() => ["", "linear", "equal_power", "ease_in", "ease_out"].map((c) => ({ value: c, label: t(c ? `audioCurves.${c}` : "field.usual") }))), onOff = computed(() => [{ value: "", label: t("field.off") }, { value: "true", label: t("field.on") }]);
const repeats = computed(() => { const now = value("loop.repeat"); return [{ value: "", label: t("field.off") }, ...[...new Set([2, 3, 4, 8, 16, ...(/^\d+$/.test(now) ? [Number(now)] : [])])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: t("blocks.times", { n }) })), { value: "infinite", label: t("audio.endless") }]; });
/** The length that is written, or how long it sounds. */
const length = computed(() => { const b = one.value; return !b ? "" : said(b, "length") || (b.sounds && desk.song ? `${+lasts(desk.song, b.sounds, 0, b.beats).toFixed(3)}s` : ""); });
/** Seconds that a clip uses of its file, the tempo that is written, and the bars that come from both. */
const used = (b: Block) => { const r = rowOf(b); return r ? usedOf(desk.source, b.clip, r.frames / r.sampleRate) : null; }, tempoIn = (b: Block) => parseFloat(said(b, "source_tempo"));
const sizeAt = (b: Block) => { const { bars } = desk.ground; return bars[barAt(bars, b.at.value)]?.size.value ?? 4; }, barsIn = (b: Block) => { const s = used(b), bpm = tempoIn(b); return s && bpm > 0 ? String(+((s * bpm) / 60 / sizeAt(b)).toFixed(2)) : ""; };
const setBars = (b: Block, text: string | null) => { const bars = Number(text), s = used(b); if (text === null) set("source_tempo", null); else if (bars > 0 && s) set("source_tempo", tempoFrom(bars * sizeAt(b), s)); };
/** How many times as long a clip gets, by the tempo where it begins. */
const longer = (b: Block) => { const own = tempoIn(b); return own > 0 ? (desk.song && b.sounds ? own / tempoAt(desk.song, b.sounds.start.value - desk.song.start.value) : 1) : parseFloat(said(b, "stretch")) || 1; }, rough = computed(() => { const x = clips.map(longer).find((n) => n < 0.75 || n > 1.5); return x === undefined ? null : +x.toFixed(2); });
const title = computed(() => (clips.length > 1 ? t("audio.many", { n: clips.length }) : clips[0]?.clip.file.value.replace(/^audio\//, "") ?? t("audio.details")));

// The slider
const turning = ref<number | null>(null), shown = computed(() => turning.value ?? gain);
watch(() => gain, () => { turning.value = null; });
const slide = (e: Event, done: boolean) => { const db = Number((e.target as HTMLInputElement).value); turning.value = db; emit("gain", db, done); };
const level = (text: string | null) => { const db = text === null ? 0 : parseFloat(text); if (Number.isFinite(db)) emit("gain", db, true); };
</script>

<template>
  <aside class="inspector" :class="{ folded: !open }" :aria-label="t('audio.details')">
    <header><b v-if="open" :title="title">{{ title }}</b><IconButton small icon="inspector" :label="t('audio.details')" :aria-expanded="open" :pressed="open" @click="desk.setting({ details: !open })" /></header>
    <template v-if="!open" />
    <p v-else-if="none && !desk.finger" class="dim">{{ t("audio.howTo") }}</p><p v-else-if="none" class="dim"><span class="name-long">{{ t("audio.howToTap", { add: t("audio.add") }) }}</span><span class="name-short">{{ t("audio.howToTap", { add: t("ask.add") }) }}</span></p>
    <p v-else-if="!clips.length" class="dim">{{ t("audio.pick") }}</p>
    <template v-else>
      <p v-if="one && !whole(one)" class="warn">{{ t("audio.missing") }}</p>
      <template v-if="one">
        <template v-if="mark !== null"><FormField :label="t('audio.mark')" :value="mark" hint="1.1" @change="emit('mark', $event)" /><hr /></template>
        <FormField :label="t('audio.at')" :value="textOf(desk.source, one.clip.at)" hint="1.1" @change="$event && emit('place', $event)" />
        <FormField :label="t('audio.length')" :value="length" :hint="t('audio.lengthHint')" @change="emit('length', $event)" />
      </template>
      <FormField :label="t('audio.gain')" :value="shown === null ? '' : `${shown}db`" :hint="shown === null ? '—' : '0db'" @change="level" />
      <input type="range" min="-24" max="24" step="0.5" :value="shown ?? 0" :aria-label="t('audio.gain')" :aria-valuetext="`${shown ?? 0} dB`" :title="t('audio.gainHint')" @input="slide($event, false)" @change="slide($event, true)" @dblclick="emit('gain', 0, true)" />
      <FormField :label="t('audio.mute')" :value="value('mute') === 'true' ? 'true' : ''" :options="onOff" @change="emit('turn', 'mute')" />
      <FormField :label="t('audio.loop')" :value="value('loop.repeat')" :options="repeats" @change="emit('loop', $event)" />
      <FormField :label="t('audio.reverse')" :value="value('reverse') === 'true' ? 'true' : ''" :options="onOff" @change="emit('turn', 'reverse')" />
      <p v-if="inRange" class="dim">{{ t("audio.inRange") }}</p>
      <FormField :label="t('audio.fadeIn')" :value="value('fade_in.duration')" :hint="hint('fade_in.duration', '0s')" @change="set('fade_in.duration', $event, 's')" />
      <FormField v-if="value('fade_in.duration')" :label="t('audio.fadeInCurve')" :value="value('fade_in.curve')" :options="curves" @change="set('fade_in.curve', $event)" />
      <FormField :label="t('audio.fadeOut')" :value="value('fade_out.duration')" :hint="hint('fade_out.duration', '0s')" @change="set('fade_out.duration', $event, 's')" />
      <FormField v-if="value('fade_out.duration')" :label="t('audio.fadeOutCurve')" :value="value('fade_out.curve')" :options="curves" @change="set('fade_out.curve', $event)" />
      <p v-if="rough !== null" class="warn" role="status">{{ t("audio.rough", { times: rough }) }}</p>
      <details :open="more" @toggle="more = ($event.target as HTMLDetailsElement).open"><summary>{{ t("audio.file") }}</summary>
        <template v-if="one">
          <FormField :label="t('audio.from')" :value="said(one, 'source_start')" hint="0s" @change="set('source_start', $event, 's')" />
          <FormField :label="t('audio.to')" :value="said(one, 'source_end')" :hint="whole(one)" @change="set('source_end', $event, 's')" />
        </template>
        <FormField :label="t('audio.tempo')" :value="value('source_tempo')" :hint="hint('source_tempo', t('audio.tempoHint'))" :off="clips.some((b) => said(b, 'stretch'))" @change="set('source_tempo', $event)" />
        <FormField v-if="one && used(one)" :label="t('audio.bars')" :value="barsIn(one)" :hint="t('audio.barsHint')" :off="!!said(one, 'stretch')" @change="setBars(one, $event)" />
        <FormField :label="t('audio.stretch')" :value="value('stretch')" :hint="hint('stretch', '1')" :off="clips.some((b) => said(b, 'source_tempo'))" @change="set('stretch', $event)" />
        <FormField :label="t('audio.transpose')" :value="value('transpose')" :hint="hint('transpose', '0st')" @change="set('transpose', $event, 'st')" />
        <FormField :label="t('audio.formant')" :value="value('formant')" :hint="hint('formant', '0st')" @change="set('formant', $event, 'st')" />
        <template v-if="one && said(one, 'loop.repeat')">
          <FormField :label="t('audio.loopFrom')" :value="said(one, 'loop.source_start')" :hint="said(one, 'source_start') || '0s'" @change="set('loop.source_start', $event, 's')" />
          <FormField :label="t('audio.loopTo')" :value="said(one, 'loop.source_end')" :hint="said(one, 'source_end') || whole(one)" @change="set('loop.source_end', $event, 's')" />
          <FormField :label="t('audio.crossfade')" :value="said(one, 'loop.crossfade')" hint="0s" @change="set('loop.crossfade', $event, 's')" />
        </template>
      </details>
    </template>
  </aside>
</template>
