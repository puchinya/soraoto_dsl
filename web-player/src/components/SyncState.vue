<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";

const { t } = useI18n(), files = useLibrary();
</script>

<template><button type="button" class="sync" :title="t('sync.open')"><AppIcon name="cloud" /><span>{{ t("sync.device") }}<small>{{ t(files.shelf.safe ? "sync.kept" : "saved.unsafe") }}</small></span></button></template>
