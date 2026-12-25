<script setup lang="ts">
import AppIcon from "./AppIcon.vue";
import type { Icon } from "./icons.ts";

/** `label` is read aloud, and with `hint` shown under the pointer. */
defineProps<{ icon: Icon; label: string; hint?: string; pressed?: boolean; small?: boolean }>();
</script>

<template>
  <button type="button" :class="small ? 'sm' : 'ic'" :aria-label="label" :title="hint ? `${label} (${hint})` : label" :aria-pressed="pressed"><AppIcon :name="icon" /></button>
</template>
