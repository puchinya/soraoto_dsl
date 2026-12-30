<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import { PHONEMES } from "./PhonemeLane.vue";
import type { Movable } from "./parameters.ts";

/** Chooses what the lane below the piano roll shows: the velocity, the phonemes, or a value that moves. */
const { all, used } = defineProps<{ all: Movable[]; /** Paths that move in this section. */ used: ReadonlySet<string>; path?: string; /** The phonemes can be shown, too. */ sings?: boolean }>();
const { t } = useI18n(), desk = useDesk(), groups = computed(() => [{ label: t("automation.used"), list: all.filter((m) => used.has(m.path)) }, { label: t("automation.unused"), list: all.filter((m) => !used.has(m.path)) }].filter((g) => g.list.length));
const pick = (e: Event) => { desk.lanes = { ...desk.lanes, [desk.channel]: (e.target as HTMLSelectElement).value }; };
</script>

<template>
  <select :aria-label="t('automation.shown')" :title="t('automation.shown')" :value="path ?? ''" @change="pick"><option value="">{{ t("notes.strengthOf") }}</option><option v-if="sings" :value="PHONEMES">{{ t("phonemes.name") }}</option><optgroup v-for="g in groups" :key="g.label" :label="g.label"><option v-for="m in g.list" :key="m.path" :value="m.path">{{ m.label }}</option></optgroup></select>
</template>
