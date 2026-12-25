<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import MixerPane from "./components/MixerPane.vue";
import ProblemList from "./components/ProblemList.vue";
import SongBar from "./components/SongBar.vue";
import SourceEditor from "./components/SourceEditor.vue";
import TimelineView from "./components/TimelineView.vue";
import ToolPanel from "./components/ToolPanel.vue";
import TransportBar from "./components/TransportBar.vue";
import { useSession } from "./stores/session.ts";

const { t } = useI18n(), store = useSession(), state = computed(() => store.state);
/** What a narrow screen shows. A wide one shows everything. */
const VIEWS = ["mixer", "source", "tools"] as const, view = ref<(typeof VIEWS)[number]>("mixer");
</script>

<template>
  <div id="appRoot" class="app" :class="[`mobile-view-${view}`, { busy: store.busy }]" :aria-busy="store.busy" :data-mode="state.mode" :data-tail="state.tail">
    <div id="busyOverlay" class="busy-overlay" aria-live="polite" :aria-hidden="!store.busy">
      <div class="busy-card"><span class="spinner" /><span id="busyText">{{ t(state.doing.key, state.doing.values ?? {}) }}</span></div>
    </div>
    <header>
      <div class="brand-row">
        <div class="brand">soraotoDSL Player</div>
        <span class="brand-badge">WASM Audio</span>
        <span id="status" class="status" :class="state.status.tone" :data-status="state.status.key">{{ t(state.status.key, state.status.values ?? {}) }}</span>
      </div>
      <TransportBar />
    </header>
    <SongBar />
    <nav class="mobile-tabs" :aria-label="t('view.label')">
      <button v-for="v in VIEWS" :key="v" class="mobile-tab" :class="{ active: view === v }" :aria-pressed="view === v" :data-mobile-view="v" @click="view = v">{{ t(`view.${v}`) }}</button>
    </nav>
    <ToolPanel />
    <main>
      <section class="editor-pane">
        <div class="pane-title"><span>{{ t("source.title") }}</span><span>{{ t("source.hint") }}</span></div>
        <SourceEditor />
      </section>
      <section class="preview-pane">
        <div class="pane-title"><span>{{ t("mixer.title") }}</span><span>{{ t("mixer.hint") }}</span></div>
        <TimelineView />
        <MixerPane />
      </section>
    </main>
    <footer><ProblemList /></footer>
  </div>
</template>
