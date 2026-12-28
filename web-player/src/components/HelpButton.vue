<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import IconButton from "./IconButton.vue";
import { ABOUT } from "./about.ts";

const { of } = defineProps<{ of: keyof typeof ABOUT; name: string }>(), { t } = useI18n(), desk = useDesk();
/** Safari gives a clicked button no focus, and the help returns to what had it. */
function open(e: MouseEvent) { (e.currentTarget as HTMLElement).focus(); desk.showHelp(ABOUT[of]); }
</script>

<template><IconButton small icon="help" class="about-area" :label="t('help.about', { name })" :data-about="of" @click="open" /></template>
