<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { useDesk } from "../stores/desk.ts";
import { useRecorder } from "../stores/recorder.ts";
import { useSession } from "../stores/session.ts";
import { useRecording } from "./recording.ts";

const { track } = defineProps<{ track: string }>(), { t } = useI18n(), store = useSession(), desk = useDesk(), rec = useRecorder(), { toggle } = useRecording();
</script>

<template><div class="ms"><button type="button" class="m" :aria-pressed="store.state.muted.has(track)" :aria-label="t('mixer.mute', { track })" :title="t('mixer.muteHint')" @click="session.toggleMute(track)">M</button><button type="button" class="s" :aria-pressed="store.state.solo.has(track)" :aria-label="t('mixer.solo', { track })" :title="t('mixer.soloHint')" @click="session.toggleSolo(track, $event.shiftKey || $event.metaKey || $event.ctrlKey)">S</button><button v-if="desk.linear.has(track)" type="button" class="r" :aria-pressed="rec.state.armed === track" :aria-label="t('record.armOf', { track })" :title="t('record.arm')" @click="toggle(track)">R</button></div></template>
