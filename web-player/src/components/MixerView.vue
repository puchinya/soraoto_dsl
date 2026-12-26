<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import ChannelStrip from "./ChannelStrip.vue";
import IconButton from "./IconButton.vue";
import { useActions } from "./actions.ts";

const { t } = useI18n(), desk = useDesk(), actions = useActions(), names = computed(() => { const of = (k: string) => desk.channels.filter((c) => c.kind === k).map((c) => c.name); return [...desk.tracks, ...of("instrument"), ...of("group"), ...of("bus"), "master"]; });
</script>

<template><div class="mix" :aria-label="t('views.mixer')"><ChannelStrip v-for="n in names" :key="n" :channel="n" tall /><div class="mix-add"><IconButton icon="add" :label="t('track.add')" @click="actions.newTrack()" /><button type="button" @click="actions.busMenu($event.currentTarget as HTMLElement)">＋ {{ t("kinds.bus") }}</button></div></div></template>
