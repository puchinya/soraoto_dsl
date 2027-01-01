<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { OfferedPlugin } from "../core/plugin/offered.ts";
import { useLibrary } from "../stores/library.ts";
import { usePluginActions } from "./pluginActions.ts";

/** Gets a plugin that a song needs, when the user asks for it. */
const { offer } = defineProps<{ offer: OfferedPlugin }>();
const { t } = useI18n(), files = useLibrary(), { getOffered } = usePluginActions();
</script>

<template>
  <button v-if="files.coming[offer.id] === undefined" type="button" class="offer" :data-get="offer.id" @click="getOffered(offer)">{{ t("folder.downloadOf", { name: offer.displayName }) }}</button>
  <button v-else type="button" class="offer" :data-get="offer.id" @click="files.cancelOffered(offer.id)">{{ t("folder.downloading") }} · {{ Math.floor(files.coming[offer.id] * 100) }}% · {{ t("folder.stop") }}</button>
</template>
