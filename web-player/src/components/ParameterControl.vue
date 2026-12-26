<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { CatalogParameter } from "../../../engine/compiler/catalog.ts";
import KnobControl from "./KnobControl.vue";
import { NOTE_LENGTHS, human, paramLabel, scaleOf, valueLabel } from "./parameters.ts";

/** One control for one parameter, whatever its type is. `text` is how the song writes it. */
const { parameter: q, value, text = "", echo = false, name, bare = false, off = false, shape = "knob", upright = false } = defineProps<{ parameter: CatalogParameter; value: unknown; text?: string; color?: string; /** Follows the tempo as a length of a note. */ echo?: boolean; name?: string; /** Shows no name. */ bare?: boolean; off?: boolean; shape?: string; upright?: boolean; /** A picture in place of the drawn control. */ sprite?: Record<string, string> }>();
const emit = defineEmits<{ put: [text: string]; number: [value: number]; move: [value: number]; calm: [] }>();
const { t } = useI18n(), label = computed(() => name ?? paramLabel(q.path, q.name)), scale = computed(() => scaleOf({ min: q.min, max: q.max, unit: q.unit })), whole = (v: number) => (q.type === "int" ? Math.round(v) : v), number = computed(() => (typeof value === "number" ? value : typeof q.default === "number" ? q.default : 0)), lengths = computed(() => (NOTE_LENGTHS.includes(text) ? NOTE_LENGTHS : [text, ...NOTE_LENGTHS])), noted = computed(() => echo && text.includes("/"));
const typed = (e: Event) => { const el = e.target as HTMLInputElement, v = Number(el.value); if (el.value.trim() && Number.isFinite(v)) emit("number", whole(Math.max(q.min, Math.min(q.max, v)))); else el.value = String(number.value); };
const lengthText = (n: string) => n.replace(/d$/, ` ${t("knob.dotted")}`).replace(/(\d)t$/, `$1 ${t("knob.triplet")}`);
</script>

<template>
  <div v-if="q.type === 'bool'" class="pc"><button type="button" :aria-label="label" :aria-pressed="!!value" :disabled="off" @click="emit('put', String(!value))"><i v-if="sprite" class="ui-sprite" :style="sprite" /><template v-else>{{ t(value ? "field.on" : "field.off") }}</template></button><span v-if="!bare">{{ label }}</span></div>
  <div v-else-if="q.type === 'enum'" class="pc"><select :aria-label="label" :disabled="off" :value="String(value)" @change="emit('put', ($event.target as HTMLSelectElement).value)"><option v-for="v in q.values" :key="v" :value="v">{{ valueLabel(v) }}</option></select><span v-if="!bare">{{ label }}</span></div>
  <div v-else-if="noted" class="pc"><select :aria-label="label" :disabled="off" :value="text" @change="($event.target as HTMLSelectElement).value ? emit('put', ($event.target as HTMLSelectElement).value) : emit('number', 0.3)"><option v-for="n in lengths" :key="n" :value="n">{{ lengthText(n) }}</option><option value="">{{ t("knob.seconds") }}</option></select><span v-if="!bare">{{ label }}</span></div>
  <div v-else-if="shape === 'slider' && !sprite" class="pc" :class="{ upright }"><input type="range" min="0" max="1" step="0.001" :aria-label="label" :aria-valuetext="human(number, q.type === 'int' ? 'int' : q.unit)" :disabled="off" :value="scale.to(number)" @input="emit('move', whole(scale.back(Number(($event.target as HTMLInputElement).value))))" @change="emit('number', whole(scale.back(Number(($event.target as HTMLInputElement).value))))"><span>{{ bare ? "" : label }} {{ human(number, q.type === "int" ? "int" : q.unit) }}</span></div>
  <div v-else-if="shape === 'number'" class="pc"><input type="number" :aria-label="label" :min="q.min" :max="q.max" :step="q.type === 'int' ? 1 : 'any'" :disabled="off" :value="+number.toPrecision(6)" @change="typed($event)" @keydown.stop><span v-if="!bare">{{ label }}</span><button v-if="echo" type="button" class="lk" @click="emit('put', '1/8')">{{ t("knob.notes") }}</button></div>
  <div v-else class="pc"><KnobControl :bare="bare" :off="off" :sprite="sprite" :label="label" :value="number" :min="q.min" :max="q.max" :unit="q.type === 'int' ? 'int' : q.unit" :color="color" @move="emit('move', whole($event))" @change="emit('number', whole($event))" @calm="emit('calm')" /><button v-if="echo" type="button" class="lk" @click="emit('put', '1/8')">{{ t("knob.notes") }}</button></div>
</template>
