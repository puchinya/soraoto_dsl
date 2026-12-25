<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

/** One value as text. It is changed when the reader leaves the field, and `null` takes it out. */
const { value, options, label } = defineProps<{ label: string; value: string; options?: readonly (string | { value: string; label: string })[]; hint?: string; unit?: string; type?: "text" | "number"; off?: boolean }>();
const emit = defineEmits<{ change: [text: string | null] }>();
const { t } = useI18n(), now = ref(value);
watch(() => value, (v) => { now.value = v; });
async function send() { const text = String(now.value).trim(); if (text === value) return; emit("change", text || null); await nextTick(); }
/** What was refused goes back. */
function pick(e: Event) { const s = e.target as HTMLSelectElement, next = s.value; s.value = value; if (next !== value) emit("change", next || null); }
const itemOf = (o: string | { value: string; label: string }) => (typeof o === "string" ? { value: o, label: o } : o);
</script>

<template>
  <label class="fr"><span>{{ label }}</span>
    <select v-if="options" :value="value" :disabled="off" @change="pick"><option v-if="!options.some((o) => itemOf(o).value === value)" :value="value">{{ value || t("field.usual") }}</option><option v-for="o in options" :key="itemOf(o).value" :value="itemOf(o).value">{{ itemOf(o).label }}</option></select>
    <input v-else v-model="now" :type="type ?? 'text'" :placeholder="hint" :disabled="off" autocomplete="off" spellcheck="false" @change="send" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown.esc.stop="now = value" /><small v-if="unit">{{ unit }}</small>
  </label>
</template>
