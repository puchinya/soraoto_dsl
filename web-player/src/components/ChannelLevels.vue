<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { Operation } from "../core/session.ts";
import { session } from "../core/page.ts";
import { itemOf, numberText, putItem } from "../edit/settings.ts";
import { textOf } from "../edit/text.ts";
import { channelOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import KnobControl from "./KnobControl.vue";

const { channel } = defineProps<{ channel: string }>(), { t } = useI18n(), desk = useDesk(), mixed = computed(() => desk.song?.channels.find((c) => c.name === channel));
const operation = (key: string, unit: string) => (v: number): Operation => (s, f) => { const c = channelOf(f, channel), i = itemOf(c, key); return putItem(s, c, key, numberText(v, unit, i?.kind === "setting" ? textOf(s, i.value) : undefined)); };
const gain = operation("gain", "db"), pan = operation("pan", "pan");
</script>

<template>
  <section v-if="mixed" class="dev"><header><h3>{{ t("sound.levels") }}</h3></header><div class="ks">
    <KnobControl :label="t('mixer.volume')" :value="mixed.gain" :min="-30" :max="12" unit="db" :color="desk.color(channel)" @move="session.preview(gain($event), true)" @change="desk.edit(gain($event), undefined, undefined, { mixing: true })" @calm="session.calm()" />
    <KnobControl :label="t('mixer.pan')" :value="mixed.pan" :min="-1" :max="1" unit="pan" :color="desk.color(channel)" @move="session.preview(pan($event), true)" @change="desk.edit(pan($event), undefined, undefined, { mixing: true })" @calm="session.calm()" />
  </div></section>
</template>
