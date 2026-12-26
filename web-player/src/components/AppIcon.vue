<script setup lang="ts">
import { computed } from "vue";
import { ICONS, type Icon } from "./icons.ts";

const { name } = defineProps<{ name: Icon }>(), path = computed<string>(() => ICONS[name]), full = computed(() => path.value.startsWith("*"));
</script>

<template>
  <svg viewBox="0 0 24 24" aria-hidden="true" class="icon" :class="{ full }"><path :d="full ? path.slice(1) : path" /></svg>
</template>
