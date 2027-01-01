<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { roomOf } from "../core/lyrics.ts";
import { useDesk } from "../stores/desk.ts";
import IconButton from "./IconButton.vue";
import LyricLine from "./LyricLine.vue";
import { useLyrics } from "./lyrics.ts";

/** The line that is sung and the next one, under every screen. */
const { t } = useI18n(), desk = useDesk(), box = ref<HTMLElement>(), { rows, at, rest, many, go } = useLyrics(box);
/** What stands there, from left to right. */
const shown = computed(() => (rest.value ? [at.value + 1] : [at.value, at.value + 1]).filter((i) => rows.value[i])), wide = computed(() => (shown.value.length ? roomOf(rows.value[shown.value[0]]) : 1));
function hide() { void desk.device({ words: false }); document.getElementById("lyricsBtn")?.focus(); }
</script>

<template>
  <section class="words-strip" :aria-label="t('lyrics.title')">
    <div ref="box" class="says" :class="{ many }" :style="{ '--wide': wide }">
      <div v-if="rest && shown.length" class="waits" :data-wait="at + 1" role="img" :aria-label="t('lyrics.waits')"><s /><s /><s /></div>
      <LyricLine v-for="(i, n) in shown" :key="i" :row="rows[i]" :index="i" :now="!rest && !n" :many="many" :limit="2" :class="{ after: rest || n }" @click="go(i)" />
    </div>
    <IconButton small icon="full" :label="t('lyrics.open')" @click="desk.openLyrics()" /><IconButton small icon="close" :label="t('lyrics.hide')" @click="hide" />
  </section>
</template>
