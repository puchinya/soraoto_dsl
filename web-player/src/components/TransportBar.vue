<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { useSession } from "../stores/session.ts";

const { t } = useI18n(), store = useSession(), mode = computed(() => (store.state.tail ? "tail" : store.state.mode));
</script>

<template>
  <div class="transport-controls">
    <button id="playBtn" class="primary" :disabled="!store.canPlay" @click="session.play()">▶ {{ t("transport.play") }}</button>
    <button id="stopBtn" class="danger" :disabled="!store.playing" @click="session.stop()">■ {{ t("transport.stop") }}</button>
    <span class="transport-spacer" />
    <span id="transportState" class="state-pill">{{ t(`mode.${mode}`) }}</span>
  </div>
</template>
