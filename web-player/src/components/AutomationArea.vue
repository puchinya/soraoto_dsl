<script setup lang="ts">
import { computed, ref } from "vue";
import type { Ratio } from "../../../engine/compiler/ratio.ts";
import { curvesOf } from "../edit/structure.ts";
import { chain } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import CurveLane from "./CurveLane.vue";
import LanePicker from "./LanePicker.vue";
import StrengthLane, { type Hit } from "./StrengthLane.vue";
import { movablesOf } from "./parameters.ts";

/** Below the piano roll, on the same time: the velocity of the notes, or the curve of one parameter. */
const { hits, zoom, left, bars, size, step } = defineProps<{ hits: Hit[]; zoom: number; left: number; bars: number; /** Quarter notes in a bar. */ size: Ratio; /** Of the grid. */ step: Ratio }>();
const emit = defineEmits<{ change: [values: Map<number, number>, e: PointerEvent] }>();
const desk = useDesk(), files = useLibrary(), lane = ref<{ scroll(x: number): void }>(), head = ref<HTMLElement>();
const all = computed(() => movablesOf(desk, files.catalog).filter((m) => !m.fixed)), used = computed(() => new Set(chain(desk.file, desk.section).flatMap(curvesOf).map((c) => c.target.text)));
const shown = computed(() => all.value.find((m) => m.path === desk.lanes[desk.channel]));
defineExpose({
  scroll: (x: number) => lane.value?.scroll(x),
  /** Puts the line of the playing position at `x`, or nowhere. */
  place(x: number | null) { if (head.value) { head.value.style.visibility = x === null ? "hidden" : "visible"; head.value.style.transform = `translateX(${x ?? 0}px)`; } },
});
</script>

<template>
  <div class="lane">
    <CurveLane v-if="shown" :key="`${desk.section}/${shown.path}`" ref="lane" :about="shown" :zoom="zoom" :left="left" :bars="bars" :size="size" :step="step"><LanePicker :all="all" :used="used" :path="shown.path" /></CurveLane>
    <template v-else><div class="lane-head"><LanePicker :all="all" :used="used" /></div><StrengthLane ref="lane" :hits="hits" :zoom="zoom" :left="left" :color="desk.color(desk.channel)" @change="(v, e) => emit('change', v, e)" /></template>
    <i ref="head" class="roll-head" />
  </div>
</template>
