<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { Ratio } from "../../../engine/compiler/ratio.ts";
import { curvesOf } from "../edit/structure.ts";
import { chain } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import CurveLane from "./CurveLane.vue";
import type { WrittenNote } from "../edit/notes.ts";
import LanePicker from "./LanePicker.vue";
import PhonemeLane, { PHONEMES } from "./PhonemeLane.vue";
import StrengthLane, { type Hit } from "./StrengthLane.vue";
import { movablesOf } from "./parameters.ts";

/** Below the piano roll, on the same time: the velocity of the notes, the curve of one parameter, or the phonemes of a voice. */
const { hits, notes, zoom, left, bars, size, step } = defineProps<{ hits: Hit[]; notes: WrittenNote[]; zoom: number; left: number; bars: number; /** Quarter notes in a bar. */ size: Ratio; /** Of the grid. */ step: Ratio }>();
const emit = defineEmits<{ change: [values: Map<number, number>, e: PointerEvent]; mark: [at: Ratio, attributes: string, e?: PointerEvent]; show: [x: number] }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), lane = ref<{ scroll(x: number): void }>(), head = ref<HTMLElement>();
const all = computed(() => movablesOf(desk, files.catalog).filter((m) => !m.fixed)), used = computed(() => new Set(chain(desk.file, desk.section).flatMap(curvesOf).map((c) => c.target.text)));
const shown = computed(() => all.value.find((m) => m.path === desk.lanes[desk.channel]));
/** Whether the instrument lets its phonemes be moved. */
const sings = computed(() => { const { song } = desk, track = song?.tracks.find((x) => x.name === desk.channel), sound = song?.channels.find((c) => c.name === (track?.channel ?? desk.channel))?.sound; return track?.family === "vocal" && !!sound && !!files.catalog[sound.name]?.phonemes; });
/** Closed, only the line with the choice stays. */
const open = computed(() => files.settings.strength);
const phonemes = computed(() => sings.value && desk.lanes[desk.channel] === PHONEMES);
defineExpose({
  scroll: (x: number) => lane.value?.scroll(x),
  /** Puts the line of the playing position at `x`, or nowhere. */
  place(x: number | null) { if (head.value) { head.value.style.visibility = x === null ? "hidden" : "visible"; head.value.style.transform = `translateX(${x ?? 0}px)`; } },
});
</script>

<template>
  <div class="lane" :class="{ closed: !open }">
    <div v-if="!open" class="lane-head"><LanePicker :all="all" :used="used" :path="phonemes ? PHONEMES : shown?.path" :sings="sings" /></div>
    <CurveLane v-else-if="shown" :key="`${desk.section}/${shown.path}`" ref="lane" :about="shown" :zoom="zoom" :left="left" :bars="bars" :size="size" :step="step"><LanePicker :all="all" :used="used" :path="shown.path" :sings="sings" /></CurveLane>
    <PhonemeLane v-else-if="phonemes" ref="lane" :notes="notes" :zoom="zoom" :left="left" :bars="bars" :size="size" :step="step" @mark="(at, text, e) => emit('mark', at, text, e)" @show="emit('show', $event)"><LanePicker :all="all" :used="used" :path="PHONEMES" sings /></PhonemeLane>
    <template v-else><div class="lane-head"><LanePicker :all="all" :used="used" :sings="sings" /></div><StrengthLane ref="lane" :hits="hits" :zoom="zoom" :left="left" :color="desk.color(desk.channel)" @change="(v, e) => emit('change', v, e)" /></template>
    <button type="button" class="lane-fold" :aria-label="t('automation.area')" :title="t(open ? 'automation.hideArea' : 'automation.showArea')" :aria-expanded="open" @click="desk.setting({ strength: !open })"><AppIcon name="fold" /></button>
    <i ref="head" class="roll-head" />
  </div>
</template>
