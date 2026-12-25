<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { LANGUAGES, type Language, setLanguage } from "../i18n/index.ts";
import { useSession } from "../stores/session.ts";
import DebugLog from "./DebugLog.vue";

const { t, locale } = useI18n(), store = useSession(), logShown = ref(false);
const language = computed({ get: () => locale.value as Language, set: setLanguage });
</script>

<template>
  <section id="toolPanel" class="tool-panel">
    <div class="tool-controls">
      <button id="refreshSongsBtn" :disabled="!store.idle" @click="session.refreshSongs()">{{ t("tools.refresh") }}</button>
      <button id="exportMidiBtn" :disabled="!store.idle" @click="session.exportMidi()">{{ t("tools.midi") }}</button>
      <button id="exportGarageBandBtn" :disabled="!store.idle" @click="session.exportMidi(true)">{{ t("tools.garageBand") }}</button>
      <button id="renderWavBtn" :disabled="!store.canPlay" @click="session.render('wav')">{{ t("tools.wav") }}</button>
      <button id="renderOpusBtn" :disabled="!store.canPlay" :title="t('tools.opusHint')" @click="session.render('opus')">{{ t("tools.opus") }}</button>
      <button id="debugToggleBtn" :aria-expanded="logShown" @click="logShown = !logShown">{{ t("tools.log") }}</button>
      <label>{{ t("tools.language") }}
        <select id="languageSelect" v-model="language"><option v-for="(name, id) in LANGUAGES" :key="id" :value="id">{{ name }}</option></select>
      </label>
    </div>
    <DebugLog v-if="logShown" />
  </section>
</template>
