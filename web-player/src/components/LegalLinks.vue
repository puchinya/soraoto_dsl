<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { LEGAL, SOURCE, legalUrl } from "./legal.ts";

const { t, locale } = useI18n();
</script>

<template>
  <ul class="links">
    <li v-for="page in LEGAL" :key="page"><a :href="legalUrl(page, locale)" target="_blank" rel="noopener">{{ t(`legal.${page}`) }}</a></li>
    <li><a :href="SOURCE" target="_blank" rel="noopener">{{ t("legal.source") }}</a></li>
  </ul>
</template>
