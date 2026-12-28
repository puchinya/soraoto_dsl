<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { usesOf } from "../edit/audio.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { useActions } from "./actions.ts";
import { nameOfAsset, useAudio } from "./audioActions.ts";
import { sizeText } from "./pluginActions.ts";
import { clockText } from "../core/timing.ts";

/** The folder `audio` of the open song. It is there when it has something in it. */
const { song } = defineProps<{ song: string }>(), { t } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), audio = useAudio();
const rows = computed(() => { void files.shelf.assets; return files.assetsOf(song).map((row) => ({ row, name: nameOfAsset(row), away: files.gone.has(row.sha256), coming: files.sync.coming.has(row.sha256), used: usesOf(desk.file, row.path).length })); });
</script>

<template>
  <details v-if="rows.length" class="plug audio-folder" open><summary class="item"><span class="head"><AppIcon name="audio" /><span><b>audio</b><small>{{ t("audio.count", { n: rows.length }) }}</small></span></span></summary>
    <div v-for="r in rows" :key="r.row.id" class="item" :data-asset="r.row.path" @contextmenu.prevent="audio.menu(r.row, $event, actions.saveBlob)">
      <button type="button" :title="r.row.path" @click="audio.menu(r.row, $event.currentTarget as HTMLElement, actions.saveBlob)"><span><b>{{ r.name }}</b><small :class="{ warn: r.away }">{{ r.away ? t(r.coming ? "folder.coming" : "audio.missing") : `${clockText(r.row.frames / r.row.sampleRate)} · ${sizeText(r.row.size)}${r.used ? "" : ` · ${t("modules.unused")}`}` }}</small></span></button>
      <IconButton small icon="more" :label="t('menu.of', { name: r.name })" @click="audio.menu(r.row, $event.currentTarget as HTMLElement, actions.saveBlob)" />
    </div>
    <button type="button" class="link" @click="audio.choose()">＋ {{ t("audio.add") }}</button>
  </details>
</template>
