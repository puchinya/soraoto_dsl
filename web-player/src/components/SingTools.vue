<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import IconButton from "./IconButton.vue";
import { type Singing, TOOLS } from "./singing.ts";

/** The tools for words and pitch. */
const { singing } = defineProps<{ singing: Singing; /** A note is chosen. */ chosen: boolean }>();
const emit = defineEmits<{ type: []; many: []; shift: [later: boolean] }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), { verse, verses, words } = singing;
</script>

<template>
  <div class="seg" role="radiogroup" :aria-label="t('singing.tools')"><IconButton v-for="(x, i) in TOOLS" :key="x.tool" small :icon="x.icon" :label="t(`singing.${x.tool}`)" :hint="String(i + 1)" role="radio" :aria-checked="files.device.tool === x.tool" :pressed="files.device.tool === x.tool" :data-tool="x.tool" @click="desk.device({ tool: x.tool })" /></div>
  <label>{{ t("singing.verse") }} <select v-model="verse"><option v-for="v in verses" :key="v" :value="v">{{ v }}</option></select></label>
  <IconButton small icon="editing" :label="t('singing.type')" hint="Enter" :disabled="!chosen || !words.known" @click="emit('type')" /><button type="button" class="key" :disabled="!words.known" @click="emit('many')">{{ t("singing.many") }}</button>
  <IconButton small icon="up" class="aside" :label="t('singing.earlier')" hint="Shift+A" :disabled="!chosen || !words.known" @click="emit('shift', false)" /><IconButton small icon="down" class="aside" :label="t('singing.later')" hint="Shift+Z" :disabled="!chosen || !words.known" @click="emit('shift', true)" />
  <span v-if="!words.known" class="dim">{{ t("singing.unknown") }}</span><span v-else-if="words.shared > 1" class="dim">{{ t("singing.shared", { n: words.shared }) }}</span>
</template>
