<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { Call } from "../../../engine/compiler/ast.ts";
import { STANDARD } from "../../../engine/compiler/library.ts";
import type { Operation } from "../core/session.ts";
import { definitions, putArgument, removeStage } from "../edit/definitions.ts";
import { textOf } from "../edit/text.ts";
import { useDesk } from "../stores/desk.ts";
import FormField from "./FormField.vue";
import IconButton from "./IconButton.vue";
import { said } from "./actions.ts";
import { wordFor } from "./parameters.ts";
import { MACROS } from "./sounds.ts";

/** Macros that notes go through, from the first to the last. */
const { calls, add } = defineProps<{ calls: readonly Call[]; add(text: string): Operation }>();
const { t, te } = useI18n(), desk = useDesk(), own = computed(() => definitions(desk.file).all.filter((d) => d.sort === "macro"));
const parameters = (name: string) => { const m = own.value.find((d) => d.name === name)?.node; return m?.kind === "macro" ? m.parameters.slice(1).map((p) => ({ name: p.name.text, type: "" as string | string[] })) : STANDARD[name]?.parameters ?? []; };
const value = (c: Call, name: string) => { const names = parameters(c.name.text).map((p) => p.name), a = c.args.find((x, i) => (x.name?.text ?? names[i]) === name); return a ? textOf(desk.source, a.value) : ""; };
const put = (c: Call, name: string, text: string | null) => desk.edit((s) => putArgument(s, c, parameters(c.name.text).map((p) => p.name), name, text));
async function pick(e: Event) { const s = e.target as HTMLSelectElement, text = s.value; s.value = ""; if (text) await desk.edit(add(text), said("macroAdded", { name: text.split("(")[0] })); }
const ownText = (d: (typeof own.value)[number]) => `${d.name}(${d.node.kind === "macro" ? d.node.parameters.slice(1).flatMap((p) => (p.default ? [] : [`${p.name.text}: 1`])).join(", ") : ""})`;
</script>

<template>
  <div v-for="c in calls" :key="c.from" class="mc">
    <div class="da"><b>{{ c.name.text }}</b><small class="dim">{{ te(`macros.${c.name.text}`) ? t(`macros.${c.name.text}`) : "" }}</small><span class="sp" /><IconButton small icon="trash" :label="t('menu.remove', { name: c.name.text })" @click="desk.edit((s, f) => removeStage(s, f, c))" /></div>
    <div v-if="parameters(c.name.text).length" class="fgr"><FormField v-for="p in parameters(c.name.text)" :key="p.name" :label="wordFor('arguments', p.name)" :value="value(c, p.name)" :options="Array.isArray(p.type) ? [{ value: '', label: t('field.usual') }, ...p.type] : undefined" :hint="t('field.usual')" @change="put(c, p.name, $event)" /></div>
  </div>
  <p v-if="!calls.length" class="dim">{{ t("macro.none") }}</p>
  <select :aria-label="t('macro.add')" @change="pick"><option value="">＋ {{ t("macro.add") }}</option><option v-for="m in MACROS.filter((x) => x.from === 'notes')" :key="m.name" :value="m.text">{{ m.name }} — {{ t(`macros.${m.name}`) }}</option><option v-for="d in own" :key="d.name" :value="ownText(d)">{{ d.name }}</option></select>
</template>
