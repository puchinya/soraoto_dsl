<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useLibrary } from "../../stores/library.ts";
import { server } from "../../core/page.ts";
import { type ServerFile, servedId } from "../../core/plugin/server.ts";
import { useServer } from "../../stores/server.ts";
import IconButton from "../IconButton.vue";
import { sizeText } from "../pluginActions.ts";
import { getFile, megabytes, showKnown, showTerms } from "../serverActions.ts";
import { SHOWN } from "./context.ts";

/** The files that the user gave to a plugin. All songs use them. */
const { slotId, label, off = false } = defineProps<{ slotId: string; label?: string; off?: boolean }>();
const { t } = useI18n(), files = useLibrary(), { panel, view, entry } = inject(SHOWN)!, slot = computed(() => entry.slots!.find((s) => s.id === slotId)!), list = computed(() => view.value.slots[slotId] ?? []);
const over = ref(false), uploading = computed(() => view.value.uploading[slotId]);
// Only the files of a sound server can come from where they are published, because it keeps them (spec §71.6).
const it = useServer(), far = servedId(entry.module) !== undefined, connected = computed(() => !far || it.state.mode === "on"), offers = computed(() => (far ? slot.value.downloads ?? [] : []).filter((d) => !list.value.some((r) => r.path === `${slotId}/${d.name}`))), coming = (name: string) => it.state.coming[`${entry.id} ${slotId}/${name}`];
const agreed = (r: unknown) => (far && (r as ServerFile).consent ? r as ServerFile : null);
/** The published file that `r` is. One from an archive has no hash of its own there, but a name. */
const known = (r: { path: string; sha256: string }) => (far ? slot.value.downloads ?? [] : []).find((d) => (d.entry ? r.path === `${slotId}/${d.name}` : r.sha256 === d.sha256));
const host = (url: string) => new URL(url).host, dropped = (e: DragEvent) => { over.value = false; if (!off && !uploading.value && e.dataTransfer?.files.length) void panel.import(slotId, [...e.dataTransfer.files]); };
</script>

<template>
  <section class="ui-files" :class="{ over }" :aria-label="label ?? slot.name" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent.stop="dropped">
    <header><b>{{ label ?? slot.name }}</b><button type="button" :disabled="off || !connected || !!uploading || list.length >= slot.max_count" @click="panel.import(slotId)">{{ uploading ? t("screen.addingFile") : t("screen.addFile", { kinds: slot.extensions.map((e) => `.${e}`).join(" ") }) }}</button></header>
    <div v-if="uploading" class="ui-upload" role="status" :data-uploading="slotId">
      <span>{{ uploading.share >= 0.95 ? t("screen.savingFileOf", { name: uploading.name }) : t("screen.addingFileOf", { name: uploading.name, percent: Math.floor(uploading.share * 100) }) }}</span>
      <progress max="1" :value="uploading.share < 0.95 ? uploading.share : undefined" :aria-label="uploading.name" />
    </div>
    <p v-if="slot.description" class="dim">{{ slot.description }}</p>
    <p v-if="slot.required && !list.length && !uploading" class="ui-note warning">{{ t("screen.needsFile") }}</p>
    <p v-if="!connected" class="ui-note warning">{{ t("server.offline") }}</p>
    <ul v-if="list.length"><li v-for="r in list" :key="r.id"><span>{{ r.path.slice(slotId.length + 1) }}</span><small>{{ far ? megabytes(r.size) : sizeText(r.size) }}{{ files.away.has(r.sha256) ? ` · ${t('folder.away')}` : "" }}</small><button v-if="agreed(r)" type="button" class="link" @click="showTerms(agreed(r)!)">{{ t("server.showTerms") }}</button><button v-else-if="known(r)" type="button" class="link" @click="showKnown(entry, known(r)!)">{{ t("server.readTerms") }}</button><IconButton small icon="trash" :label="t('menu.remove', { name: r.path.slice(slotId.length + 1) })" :disabled="off || !connected" @click="panel.drop(r)" /></li></ul>
    <ul v-if="offers.length" class="offers"><li v-for="d in offers" :key="d.name" :data-offer="d.name"><span><b>{{ d.title }}</b><small>{{ [d.unavailable ?? d.description, megabytes(d.size)].filter(Boolean).join(" · ") }}</small><progress v-if="coming(d.name) !== undefined" max="1" :value="coming(d.name)" :aria-label="d.title" /></span>
      <button v-if="coming(d.name) !== undefined" type="button" @click="server.cancel(entry.id, `${slotId}/${d.name}`)">{{ t("server.stop") }}</button><button v-else type="button" class="go" :disabled="off || !connected || !!d.unavailable" @click="getFile(entry, slotId, d)">{{ t("server.get") }}</button></li></ul>
    <a v-if="slot.terms_url" :href="slot.terms_url" target="_blank" rel="noopener noreferrer">{{ t("screen.terms") }} ({{ host(slot.terms_url) }})</a>
  </section>
</template>
