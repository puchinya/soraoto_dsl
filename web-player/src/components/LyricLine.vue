<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { Row } from "../core/lyrics.ts";
import { textIn } from "../core/lyrics.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";

/** One line of the words. Pressing it goes there. */
const { row, index, limit = Infinity } = defineProps<{ row: Row; index: number; now?: boolean; /** Each singer has a color and a name. */ many: boolean; /** How many singers there is room for. */ limit?: number }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), voices = computed(() => row.voices.slice(0, limit)), rest = computed(() => row.voices.length - voices.value.length);
</script>

<template>
  <button type="button" class="line-of" :class="{ now }" :data-line="index" :aria-current="now || undefined" :aria-label="row.voices.map((v) => (many ? `${v.tracks.join('、')}: ${textIn(v)}` : textIn(v))).join(' / ')" :title="t('lyrics.from')">
    <span v-for="(v, i) in voices" :key="i" class="voice" :style="many ? { '--v': desk.color(v.tracks[0]) } : undefined"><template v-if="many && files.device.singers"><em v-for="name in v.tracks" :key="name" :style="{ '--v': desk.color(name) }">{{ name }}</em></template><span v-for="(p, n) in v.pieces" :key="n" class="piece"><i v-if="files.device.ruby && v.pieces.some((x) => x.reading)">{{ p.reading ?? " " }}</i><span>{{ p.text }}{{ p.space ? " " : "" }}</span></span></span>
    <small v-if="rest">{{ t("lyrics.others", { n: rest }) }}</small>
  </button>
</template>
