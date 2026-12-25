<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { addCurve, curvesOf } from "../edit/structure.ts";
import { numberText, putItem } from "../edit/settings.ts";
import { append, replace, textOf } from "../edit/text.ts";
import { sectionOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import CurveEditor from "./CurveEditor.vue";
import FormField from "./FormField.vue";
import { said } from "./actions.ts";
import { movables } from "./parameters.ts";

const { t } = useI18n(), desk = useDesk(), files = useLibrary();
const can = computed(() => { const track = desk.song?.tracks.find((x) => x.name === desk.channel), c = desk.song?.channels.find((x) => x.name === desk.channel) ?? (track && desk.song?.channels.find((x) => x.name === track.channel)); return c ? movables({ ...c, name: desk.channel }, track?.family, desk.laned.get(desk.channel) ?? false, !!track?.shared, files.catalog) : []; });
const curves = computed(() => { try { return curvesOf(sectionOf(desk.file, desk.section)).filter((c) => c.target.text.startsWith(`${desk.channel}.`)); } catch { return []; } }), free = computed(() => can.value.filter((m) => !curves.value.some((c) => c.target.text === m.path)));
const label = (path: string) => can.value.find((m) => m.path === path)?.label ?? path.split(".").slice(1).join(" › ");
async function add(e: Event) {
  const s = e.target as HTMLSelectElement, m = can.value.find((x) => x.path === s.value);
  s.value = "";
  if (!m) return;
  const level = numberText(Math.max(m.scale.min, Math.min(m.scale.max, m.value)), m.scale.unit);
  await desk.edit((source, file) => { const section = sectionOf(file, desk.section); return m.fixed ? append(source, section, `${m.path}: ${m.fixed}`) : addCurve(source, section, m.path, level); }, said("moves", { name: m.label }));
}
const isNumber = (text: string) => /^-?[\d.]+[a-z%]*$/i.test(text);
</script>

<template>
  <div class="panel">
    <p v-if="!can.length" class="empty">{{ t("automation.never") }}</p>
    <template v-else>
      <div class="add"><select :aria-label="t('automation.add')" @change="add"><option value="">＋ {{ t("automation.add") }}</option><option v-for="m in free" :key="m.path" :value="m.path">{{ m.label }}</option></select><span class="dim">{{ t("automation.hint") }}</span></div>
      <p v-if="!curves.length" class="empty">{{ t("automation.none", { section: desk.section }) }}</p>
    </template>
    <template v-for="c in curves" :key="c.target.text">
      <CurveEditor v-if="c.value.kind === 'curve'" :node="c" :section="desk.section" :about="can.find((m) => m.path === c.target.text && !m.fixed)" :label="label(c.target.text)" />
      <section v-else class="curve"><FormField :label="label(c.target.text)" :value="textOf(desk.source, c.value)" :hint="t('field.gone')" @change="desk.edit((s, f) => putItem(s, sectionOf(f, desk.section), c.target.text, $event))" /><button v-if="isNumber(textOf(desk.source, c.value))" type="button" @click="desk.edit((s) => replace(c, `${c.target.text} { ${textOf(s, c.value)} -> ${textOf(s, c.value)} }`))">{{ t("automation.line") }}</button></section>
    </template>
  </div>
</template>
