<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import IconButton from "./IconButton.vue";
import { useBlocks } from "./blocks.ts";

/** Repeats bars, and gives them a name. `bar` is where the user is. */
const { bar, voice } = defineProps<{ bar: number; voice?: string }>(), { t } = useI18n(), desk = useDesk(), blocks = useBlocks();
</script>

<template>
  <span class="bar" /><IconButton small icon="loop" :label="t('blocks.repeatBars')" @click="blocks.repeat(bar, voice)" /><IconButton small icon="definitions" :label="t('blocks.variables')" @click="desk.openMenu($event.currentTarget as HTMLElement, blocks.entries(bar, voice).slice(1))" />
</template>
