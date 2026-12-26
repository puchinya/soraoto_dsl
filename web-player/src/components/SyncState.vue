<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import type { Icon } from "./icons.ts";

/** How the sync is, for everything or for one file, such as `song:id`. */
const { of } = defineProps<{ of?: string }>(), { t } = useI18n(), files = useLibrary();
const mode = computed(() => { const s = files.sync; return !of || s.mode === "off" ? s.mode : s.failed.has(of) ? "failed" : s.pending.has(of) ? (s.mode === "synced" ? "waiting" : s.mode) : "synced"; });
const icon = computed<Icon>(() => ({ off: "cloud", again: "warning", syncing: "sync", offline: "cloud", failed: "error", waiting: "history", synced: "check" } as const)[mode.value]);
const more = computed(() => { const s = files.sync, n = s.pending.size; return s.mode === "off" ? t(files.shelf.safe ? "sync.kept" : "saved.unsafe") : n ? t("sync.pending", { n }) : s.trouble && s.mode === "failed" ? t(`trouble.${s.trouble}`) : t("sync.drive"); });
</script>

<template>
  <span v-if="of" class="state" :data-sync="mode" :title="t(`syncMode.${mode}`)" role="img" :aria-label="t(`syncMode.${mode}`)"><AppIcon :name="icon" /></span>
  <button v-else type="button" class="sync" :data-sync="mode" :title="t('sync.open')"><AppIcon :name="mode === 'off' || mode === 'synced' ? 'cloud' : icon" /><span aria-live="polite">{{ mode === "off" ? t("sync.device") : t(`syncMode.${mode}`) }}<small>{{ more }}</small></span></button>
</template>
