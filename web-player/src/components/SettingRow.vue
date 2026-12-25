<script setup lang="ts">
/** One line of the settings: a switch, a list or what the slot has. */
defineProps<{ label: string; note?: string; on?: boolean; value?: string; options?: { value: string; label: string }[]; off?: boolean }>();
const emit = defineEmits<{ toggle: [on: boolean]; choose: [value: string] }>();
</script>

<template>
  <component :is="$slots.default ? 'div' : 'label'" class="so"><span>{{ label }}<small v-if="note">{{ note }}</small></span><slot>
    <select v-if="options" :value="value" :aria-label="label" :disabled="off" @change="emit('choose', ($event.target as HTMLSelectElement).value)"><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>
    <input v-else type="checkbox" role="switch" :checked="on" :aria-label="label" :disabled="off" @change="emit('toggle', ($event.target as HTMLInputElement).checked)" /></slot></component>
</template>
