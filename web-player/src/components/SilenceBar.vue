<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { Quiet } from "../edit/clips.ts";

/** What counts as silence. The clip above shows at once what is left. */
const { quiet, count } = defineProps<{ quiet: Quiet; /** Clips that there will be. */ count: number }>();
const emit = defineEmits<{ change: [quiet: Quiet]; done: [apply: boolean] }>();
const { t } = useI18n(), TIMES = ["least", "before", "after"] as const, number = (e: Event) => { const n = Number((e.target as HTMLInputElement).value); return Number.isFinite(n) ? n : 0; };
</script>

<template>
  <div class="tools silence" role="group" :aria-label="t('audio.silence')" @keydown.esc.stop="emit('done', false)">
    <b>{{ t("audio.silence") }}</b>
    <label>{{ t("audio.level") }} <input type="range" min="-60" max="-6" step="1" :value="quiet.level" @input="emit('change', { ...quiet, level: number($event) })" /><output>{{ quiet.level }}dB</output></label>
    <label v-for="k in TIMES" :key="k">{{ t(`audio.${k}`) }} <input type="number" min="0" step="0.01" :value="quiet[k]" @change="emit('change', { ...quiet, [k]: Math.max(0, number($event)) })" />{{ t("audio.seconds") }}</label>
    <span class="dim" aria-live="polite">{{ count ? t("audio.become", { n: count }) : t("audio.nothingLeft") }}</span><span class="sp" />
    <button type="button" class="key" @click="emit('done', false)">{{ t("ask.cancel") }}</button><button type="button" class="key go" :disabled="!count" @click="emit('done', true)">{{ t("audio.apply") }}</button>
  </div>
</template>
