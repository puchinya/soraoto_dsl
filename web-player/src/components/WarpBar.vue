<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { SENSE } from "../edit/transients.ts";
import IconButton from "./IconButton.vue";

/** What the warp tool does with whole clips. The markers are on the clips above. */
const { sense, grid, power, note, marked, ready, bent } = defineProps<{ sense: number; grid: string; power: number; note: string; /** A marker is chosen. */ marked: boolean; /** There is something to quantize. */ ready: boolean; /** A chosen clip has markers. */ bent: boolean }>();
const emit = defineEmits<{ sense: [value: number]; grid: [value: string]; power: [value: number]; even: []; drop: []; flat: [] }>();
const { t } = useI18n(), number = (e: Event) => Number((e.target as HTMLInputElement).value);
</script>

<script lang="ts">
/** Quarter notes of the grids that sounds go to. */
export const WARP_GRIDS: Record<string, number> = { "1/4": 1, "1/8": 1 / 2, "1/16": 1 / 4, "1/8T": 1 / 3, "1/16T": 1 / 6 };
</script>

<template>
  <div class="tools silence" role="group" :aria-label="t('audio.warp')">
    <b>{{ t("audio.warp") }}</b>
    <label>{{ t("audio.sense") }} <input type="range" min="0" max="100" step="1" :value="sense" @input="emit('sense', number($event))" @dblclick="emit('sense', SENSE)" /><output>{{ sense }}%</output></label>
    <label>{{ t("audio.evenGrid") }} <select :value="grid" @change="emit('grid', ($event.target as HTMLSelectElement).value)"><option v-for="(_, g) in WARP_GRIDS" :key="g" :value="g">{{ g.endsWith("T") ? t("audio.triplet", { n: g.slice(0, -1) }) : g }}</option></select></label>
    <label>{{ t("audio.power") }} <input type="range" min="0" max="100" step="1" :value="power" @input="emit('power', number($event))" @dblclick="emit('power', 100)" /><output>{{ power }}%</output></label>
    <button type="button" class="key go" :disabled="!ready" @click="emit('even')">{{ t("audio.even") }}</button>
    <span class="dim" aria-live="polite">{{ note }}</span><span class="sp" />
    <IconButton v-if="marked" small icon="trash" :label="t('audio.markDrop')" hint="Delete" @click="emit('drop')" /><button v-if="bent" type="button" class="key" @click="emit('flat')">{{ t("audio.flat") }}</button>
  </div>
</template>
