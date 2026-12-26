<script setup lang="ts">
import { computed, inject } from "vue";
import { useI18n } from "vue-i18n";
import { useLibrary } from "../../stores/library.ts";
import IconButton from "../IconButton.vue";
import { sizeText } from "../pluginActions.ts";
import { SHOWN } from "./context.ts";

/** The files that the user gave to a plugin. All songs use them. */
const { slotId, label, off = false } = defineProps<{ slotId: string; label?: string; off?: boolean }>();
const { t } = useI18n(), files = useLibrary(), { panel, view, entry } = inject(SHOWN)!, slot = computed(() => entry.slots!.find((s) => s.id === slotId)!), list = computed(() => view.value.slots[slotId] ?? []);
const host = (url: string) => new URL(url).host, dropped = (e: DragEvent) => { if (!off && e.dataTransfer?.files.length) void panel.import(slotId, [...e.dataTransfer.files]); };
</script>

<template>
  <section class="ui-files" :aria-label="label ?? slot.name" @dragover.prevent @drop.prevent.stop="dropped">
    <header><b>{{ label ?? slot.name }}</b><button type="button" :disabled="off || list.length >= slot.max_count" @click="panel.import(slotId)">{{ t("screen.addFile", { kinds: slot.extensions.map((e) => `.${e}`).join(" ") }) }}</button></header>
    <p v-if="slot.description" class="dim">{{ slot.description }}</p>
    <p v-if="slot.required && !list.length" class="ui-note warning">{{ t("screen.needsFile") }}</p>
    <ul v-if="list.length"><li v-for="r in list" :key="r.id"><span>{{ r.path.slice(slotId.length + 1) }}</span><small>{{ sizeText(r.size) }}{{ files.away.has(r.sha256) ? ` · ${t('folder.away')}` : "" }}</small><IconButton small icon="trash" :label="t('menu.remove', { name: r.path.slice(slotId.length + 1) })" :disabled="off" @click="panel.drop(r)" /></li></ul>
    <a v-if="slot.terms_url" :href="slot.terms_url" target="_blank" rel="noopener noreferrer">{{ t("screen.terms") }} ({{ host(slot.terms_url) }})</a>
  </section>
</template>
