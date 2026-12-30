<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { Clip } from "../../../engine/compiler/ast.ts";
import { tempoAt } from "../core/timing.ts";
import { clipsIn, moveAudio, removeAudio, setAudio, tempoFrom, usedOf, valueIn } from "../edit/audio.ts";
import { inTurn } from "../edit/check.ts";
import { textOf } from "../edit/text.ts";
import { partIn, sectionOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import FormField from "./FormField.vue";
import { useAudio } from "./audioActions.ts";

/** The audio files that a clip plays: where each one begins, which part of it, and how loud. */
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), audio = useAudio(), here = computed(() => partIn(sectionOf(desk.file, desk.section), desk.channel)), clips = computed(() => clipsIn(here.value));
const value = (c: Clip, path: string) => { const v = valueIn(c, path); return v ? textOf(desk.source, v) : ""; };
const rowOf = (c: Clip) => files.open.song && files.shelf.assets.find((a) => a.song === files.open.song!.id && a.path === c.file.value.normalize("NFC")), whole = (c: Clip) => { const r = rowOf(c); return r ? `${+(r.frames / r.sampleRate).toFixed(3)}s` : ""; };
/** The clip with a number in the text as it is then. */
const nth = (n: number, f: Parameters<typeof sectionOf>[0]) => clipsIn(partIn(sectionOf(f, desk.section), desk.channel))[n];
/** A number alone gets the unit that belongs there. */
const plain = (text: string | null, unit: string) => (text && /^[+-]?[\d.]+$/.test(text) ? text + unit : text);
const set = (n: number, path: string, text: string | null) => desk.edit((s, f) => inTurn(s, [(a, b) => setAudio(a, nth(n, b), path, text), ...(path === "loop.repeat" && text === "infinite" && !valueIn(nth(n, f), "length") ? [(a: string, b: typeof f) => setAudio(a, nth(n, b), "length", `${desk.barsOf(desk.section)}bars`)] : [])]));
const curves = computed(() => ["", "linear", "equal_power", "ease_in", "ease_out"].map((c) => ({ value: c, label: t(c ? `audioCurves.${c}` : "field.usual") }))), repeats = computed(() => [{ value: "", label: t("field.off") }, ...["2", "3", "4", "8", "16"].map((n) => ({ value: n, label: t("blocks.times", { n }) })), { value: "infinite", label: t("audio.endless") }]);
/** Seconds that a clip uses of its file, the tempo that is written, and the bars that come from both. */
const used = (c: Clip) => { const r = rowOf(c); return r ? usedOf(desk.source, c, r.frames / r.sampleRate) : null; }, tempoIn = (c: Clip) => parseFloat(value(c, "source_tempo"));
const barsIn = (c: Clip) => { const s = used(c), bpm = tempoIn(c); return s && bpm > 0 ? String(+((s * bpm) / 60 / desk.barSize()).toFixed(2)) : ""; };
const setBars = (n: number, c: Clip, text: string | null) => { const bars = Number(text), s = used(c); if (text === null) void set(n, "source_tempo", null); else if (bars > 0 && s) void set(n, "source_tempo", tempoFrom(bars * desk.barSize(), s)); };
/** How many times as long a clip gets, by the tempo at the start of its section. */
const longer = (c: Clip) => { const i = desk.plays.get(desk.section)?.[0], { song } = desk, own = tempoIn(c); return own > 0 ? (song && i !== undefined ? own / tempoAt(song, song.sections[i].start.value - song.start.value) : 1) : parseFloat(value(c, "stretch")) || 1; };
const rough = (c: Clip) => { const x = longer(c); return x < 0.75 || x > 1.5; };
</script>

<template>
  <section class="card audio-clips"><h3>{{ t("audio.title") }}</h3>
    <div v-for="(c, n) in clips" :key="n" class="audio-clip" :data-audio="c.file.value">
      <div class="da"><b :title="c.file.value">{{ c.file.value.replace(/^audio\//, "") }}</b><small v-if="whole(c)" class="dim">{{ whole(c) }}</small><small v-else class="warn">{{ t("audio.missing") }}</small><span class="sp" /><button type="button" class="red" :aria-label="t('audio.dropOf', { name: c.file.value })" @click="desk.edit((s, f) => removeAudio(s, f, desk.section, desk.channel, nth(n, f)))">{{ t("audio.drop") }}</button></div>
      <div class="audio-fields">
        <FormField :label="t('audio.at')" :value="textOf(desk.source, c.at)" hint="1.1" @change="$event && desk.edit((_, f) => moveAudio(nth(n, f), $event!))" />
        <FormField :label="t('audio.gain')" :value="value(c, 'gain')" hint="0db" @change="set(n, 'gain', plain($event, 'db'))" />
        <FormField :label="t('audio.from')" :value="value(c, 'source_start')" hint="0s" @change="set(n, 'source_start', plain($event, 's'))" />
        <FormField :label="t('audio.to')" :value="value(c, 'source_end')" :hint="whole(c)" @change="set(n, 'source_end', plain($event, 's'))" />
        <FormField :label="t('audio.tempo')" :value="value(c, 'source_tempo')" :hint="t('audio.tempoHint')" :off="!!value(c, 'stretch')" @change="set(n, 'source_tempo', $event)" />
        <FormField v-if="used(c)" :label="t('audio.bars')" :value="barsIn(c)" :hint="t('audio.barsHint')" :off="!!value(c, 'stretch')" @change="setBars(n, c, $event)" />
        <FormField :label="t('audio.stretch')" :value="value(c, 'stretch')" hint="1" :off="!!value(c, 'source_tempo')" @change="set(n, 'stretch', $event)" />
        <FormField :label="t('audio.transpose')" :value="value(c, 'transpose')" hint="0st" @change="set(n, 'transpose', plain($event, 'st'))" />
        <FormField :label="t('audio.formant')" :value="value(c, 'formant')" hint="0st" @change="set(n, 'formant', plain($event, 'st'))" />
        <FormField :label="t('audio.fadeIn')" :value="value(c, 'fade_in.duration')" hint="0s" @change="set(n, 'fade_in.duration', plain($event, 's'))" />
        <FormField v-if="value(c, 'fade_in.duration')" :label="t('audio.fadeInCurve')" :value="value(c, 'fade_in.curve')" :options="curves" @change="set(n, 'fade_in.curve', $event)" />
        <FormField :label="t('audio.fadeOut')" :value="value(c, 'fade_out.duration')" hint="0s" @change="set(n, 'fade_out.duration', plain($event, 's'))" />
        <FormField v-if="value(c, 'fade_out.duration')" :label="t('audio.fadeOutCurve')" :value="value(c, 'fade_out.curve')" :options="curves" @change="set(n, 'fade_out.curve', $event)" />
        <FormField :label="t('audio.reverse')" :value="value(c, 'reverse') === 'true' ? 'true' : ''" :options="[{ value: '', label: t('field.off') }, { value: 'true', label: t('field.on') }]" @change="set(n, 'reverse', $event)" />
        <FormField :label="t('audio.loop')" :value="value(c, 'loop.repeat')" :options="repeats" @change="set(n, 'loop.repeat', $event)" />
        <template v-if="value(c, 'loop.repeat')">
          <FormField :label="t('audio.loopFrom')" :value="value(c, 'loop.source_start')" :hint="value(c, 'source_start') || '0s'" @change="set(n, 'loop.source_start', plain($event, 's'))" />
          <FormField :label="t('audio.loopTo')" :value="value(c, 'loop.source_end')" :hint="value(c, 'source_end') || whole(c)" @change="set(n, 'loop.source_end', plain($event, 's'))" />
          <FormField :label="t('audio.crossfade')" :value="value(c, 'loop.crossfade')" hint="0s" @change="set(n, 'loop.crossfade', plain($event, 's'))" />
        </template>
        <FormField :label="t('audio.length')" :value="value(c, 'length')" :hint="t('audio.lengthHint')" @change="set(n, 'length', plain($event, 'bars'))" />
      </div>
      <small v-if="rough(c)" class="warn" role="status">{{ t("audio.rough", { times: +longer(c).toFixed(2) }) }}</small>
    </div>
    <button type="button" @click="audio.choose({ section: desk.section, track: desk.channel })">＋ {{ t("audio.add") }}</button>
  </section>
</template>
