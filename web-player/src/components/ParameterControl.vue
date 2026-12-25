<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { CatalogParameter } from "../../../engine/compiler/catalog.ts";
import KnobControl from "./KnobControl.vue";
import { NOTE_LENGTHS, paramLabel, valueLabel } from "./parameters.ts";

/** One control for one parameter, whatever its type is. `text` is how the song writes it. */
const { parameter: q, value, text = "", echo = false } = defineProps<{ parameter: CatalogParameter; value: unknown; text?: string; color?: string; /** Follows the tempo as a length of a note. */ echo?: boolean }>();
const emit = defineEmits<{ put: [text: string]; number: [value: number]; move: [value: number]; calm: [] }>();
const { t } = useI18n(), label = computed(() => paramLabel(q.path)), number = computed(() => (typeof value === "number" ? value : typeof q.default === "number" ? q.default : 0)), lengths = computed(() => (NOTE_LENGTHS.includes(text) ? NOTE_LENGTHS : [text, ...NOTE_LENGTHS])), noted = computed(() => echo && text.includes("/"));
const lengthText = (n: string) => n.replace(/d$/, ` ${t("knob.dotted")}`).replace(/(\d)t$/, `$1 ${t("knob.triplet")}`);
</script>

<template>
  <div v-if="q.type === 'bool'" class="pc"><button type="button" :aria-label="label" :aria-pressed="!!value" @click="emit('put', String(!value))">{{ t(value ? "field.on" : "field.off") }}</button><span>{{ label }}</span></div>
  <div v-else-if="q.type === 'enum'" class="pc"><select :aria-label="label" :value="String(value)" @change="emit('put', ($event.target as HTMLSelectElement).value)"><option v-for="v in q.values" :key="v" :value="v">{{ valueLabel(v) }}</option></select><span>{{ label }}</span></div>
  <div v-else-if="noted" class="pc"><select :aria-label="label" :value="text" @change="($event.target as HTMLSelectElement).value ? emit('put', ($event.target as HTMLSelectElement).value) : emit('number', 0.3)"><option v-for="n in lengths" :key="n" :value="n">{{ lengthText(n) }}</option><option value="">{{ t("knob.seconds") }}</option></select><span>{{ label }}</span></div>
  <div v-else class="pc"><KnobControl :label="label" :value="number" :min="q.min" :max="q.max" :unit="q.type === 'int' ? 'int' : q.unit" :color="color" @move="emit('move', $event)" @change="emit('number', $event)" @calm="emit('calm')" /><button v-if="echo" type="button" class="lk" @click="emit('put', '1/8')">{{ t("knob.notes") }}</button></div>
</template>
