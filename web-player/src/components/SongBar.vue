<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import type { PublishedSong } from "../core/session.ts";
import { useSession } from "../stores/session.ts";

const { t } = useI18n(), store = useSession(), songs = computed(() => store.state.songs), chosen = ref("");
const groups = computed(() => {
  const all = new Map<string, PublishedSong[]>();
  for (const song of songs.value ?? []) all.set(song.category, [...all.get(song.category) ?? [], song]);
  return all;
});
// A new list keeps the choice when it still has the song.
watch(songs, (list) => { if (!list?.some((s) => s.id === chosen.value)) chosen.value = list?.[0]?.id ?? ""; });
const tempo = computed(() => Math.round(store.state.view?.tempo ?? 120));
</script>

<template>
  <section class="persistent-controls" :aria-label="t('song.controls')">
    <div class="persistent-control-label">{{ t("song.label") }}</div>
    <div class="song-row">
      <label for="sampleSelect">{{ t("song.label") }}</label>
      <select id="sampleSelect" v-model="chosen" :disabled="!store.idle">
        <option v-if="!songs?.length" value="">{{ t(songs ? "song.failed" : "song.waiting") }}</option>
        <optgroup v-for="[category, list] in groups" :key="category" :label="category || t('song.other')">
          <option v-for="s in list" :key="s.id" :value="s.id">{{ s.title }} · {{ s.tempo ?? "?" }} BPM</option>
        </optgroup>
      </select>
      <button id="loadSampleBtn" :disabled="!store.idle || !chosen" @click="session.loadPublished(chosen)">{{ t("song.load") }}</button>
      <button id="compileBtn" class="persistent-compile" :disabled="store.busy" @click="session.compile()">{{ t("song.compile") }}</button>
      <label class="persistent-bpm">BPM <output id="tempo">{{ tempo }}</output></label>
    </div>
  </section>
</template>
