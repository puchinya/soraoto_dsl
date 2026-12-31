<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { SENSE } from "../edit/transients.ts";
import IconButton from "./IconButton.vue";

/** How many transients split a clip. The markers are on the clip above. */
const { sense, count, waiting, marked } = defineProps<{ sense: number; /** Clips that there will be. */ count: number; /** The file is still looked at. */ waiting: boolean; /** A marker is chosen. */ marked: boolean }>();
const emit = defineEmits<{ sense: [value: number]; drop: []; done: [apply: boolean] }>();
const { t } = useI18n();
</script>

<template>
  <div class="tools silence" role="group" :aria-label="t('audio.transients')" @keydown.esc.stop="emit('done', false)">
    <b>{{ t("audio.transients") }}</b>
    <label>{{ t("audio.sense") }} <input type="range" min="0" max="100" step="1" :value="sense" @input="emit('sense', Number(($event.target as HTMLInputElement).value))" @dblclick="emit('sense', SENSE)" /><output>{{ sense }}%</output></label>
    <IconButton v-if="marked" small icon="trash" :label="t('audio.markDrop')" hint="Delete" @click="emit('drop')" />
    <span class="dim" aria-live="polite">{{ waiting ? t("audio.finding") : count > 1 ? t("audio.become", { n: count }) : t("audio.noTransients") }}</span><span class="sp" />
    <button type="button" class="key" @click="emit('done', false)">{{ t("ask.cancel") }}</button><button type="button" class="key go" :disabled="count < 2" @click="emit('done', true)">{{ t("audio.split") }}</button>
  </div>
</template>
