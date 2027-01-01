<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { LicenseShown } from "./licenses.ts";

/** The licenses of a plugin. None: it is a part of this app. */
defineProps<{ list: LicenseShown[] }>();
const { t } = useI18n();
</script>

<template>
  <div class="licenses">
    <p v-if="!list.length">{{ t("licenses.app") }}</p>
    <details v-for="(l, i) in list" :key="i"><summary>{{ l.title }}</summary>
      <p v-for="line in l.lines" :key="line">{{ line }}</p><p v-if="l.url"><a :href="l.url" target="_blank" rel="noopener noreferrer">{{ l.url }}</a></p>
      <pre tabindex="0" :aria-label="l.title">{{ l.text }}</pre>
    </details>
  </div>
</template>
