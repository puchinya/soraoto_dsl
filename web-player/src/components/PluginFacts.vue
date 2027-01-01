<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { CatalogParameter } from "../../../engine/compiler/catalog.ts";
import { importPath } from "../core/plugin/plugins.ts";
import { importPlugin } from "../edit/definitions.ts";
import { exactText } from "../edit/settings.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import GuideText from "./GuideText.vue";
import IconButton from "./IconButton.vue";
import LicenseList from "./LicenseList.vue";
import { type PluginShown, sizeText, view } from "./pluginInfo.ts";

/** Everything that a plugin says about itself. */
const { it } = defineProps<{ it: PluginShown }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), find = ref(""), moving = ref(false), copied = ref("");

// How a song uses it. The name is that of the open song, or the one that it would get.
const inSong = computed(() => !!files.open.song || files.open.sample !== null);
const asked = computed(() => (it.row ? { plugin: it.row.plugin, name: it.row.name, path: importPath(it.row) } : undefined));
const used = computed(() => asked.value && importPlugin(desk.source, desk.file, asked.value, Object.keys(files.catalog))), name = computed(() => used.value?.name ?? it.name);
const line = computed(() => asked.value && `import plugin ${name.value} from ${asked.value.path}`);
const add = () => desk.edit((s, f) => importPlugin(s, f, asked.value!, Object.keys(files.catalog)).changes);
async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); copied.value = t("info.copied", { text }); } catch { copied.value = t("info.notCopied"); }
}

const yes = (v: unknown) => t(v ? "info.yes" : "info.no"), need = (v: unknown) => t(v ? "info.required" : "info.optional");
const written = (p: CatalogParameter, v: number | string | boolean) => (typeof v === "boolean" ? t(v ? "field.on" : "field.off") : exactText(v, p.unit, p.type));
const rangeOf = (p: CatalogParameter) => (p.values ? p.values.join(" / ") : p.type === "bool" ? `${t("field.on")} / ${t("field.off")}` : `${written(p, p.min)} – ${written(p, p.max)}`);
/** `cells` are for the columns between the name and the text. */
interface Line { name: string; label?: string; cells: string[]; text?: string; copy?: string }
interface Part { key: string; heads: string[]; lines: Line[]; count: number }
const parameters = computed(() => it.entry?.parameters.filter((p) => !p.hidden) ?? []);
const parts = computed((): Part[] => {
  const e = it.entry, words = find.value.trim().toLowerCase();
  if (!e) return [];
  const part = (key: string, heads: string[], lines: Line[], count = lines.length): Part => ({ key, heads, lines, count });
  return [
    part("parameters", ["range", "initial", "automation"], parameters.value.filter((p) => (!moving.value || (p.automation !== "none" && !p.readOnly)) && `${p.path} ${p.name ?? ""} ${p.description ?? ""}`.toLowerCase().includes(words)).map((p) => ({
      name: p.path, label: p.name, cells: [rangeOf(p), written(p, p.default), yes(p.automation !== "none" && !p.readOnly)], text: p.description, ...(!p.readOnly && { copy: `${p.path}: ${exactText(p.default, p.unit, p.type)}` }),
    })), parameters.value.length),
    part("state", ["type", "keptIn", "need"], (["song", "user"] as const).flatMap((kept) => (e.schema?.[kept] ?? []).map((s) => ({ name: s.path, cells: [s.values?.join(" / ") ?? `${t(`stateTypes.${s.type}`)}${s.min != null && s.max != null ? ` ${s.min} – ${s.max}` : ""}`, t(`info.${kept}`), need(s.required)], text: s.description })))),
    part("presets", [], Object.keys(e.presets).map((n) => ({ name: n, cells: [], text: e.presets_about?.[n] }))),
    part("files", ["kinds", "most", "each", "need"], (e.slots ?? []).map((s) => ({ name: s.id, label: s.name, cells: [s.extensions.map((x) => `.${x}`).join(" "), String(s.max_count), sizeText(s.max_bytes), need(s.required)], text: s.description ?? "" }))),
    part("commands", ["takes"], (e.commands ?? []).map((c) => ({ name: c.id, label: c.name, cells: [c.parameters.map((p) => p.name).join(", ")], text: c.description ?? "" }))),
    part("outputs", [], (e.outputs ?? []).map((o) => ({ name: o.path, label: o.name, cells: [] }))),
  ].filter((p) => p.count);
});
const told = (p: Part, l: Line) => l.cells.map((c, i) => (c ? `${t(`info.${p.heads[i]}`)} ${c}` : "")).filter(Boolean).join(" · ");
</script>

<template>
  <div class="facts">
    <p v-if="it.about">{{ it.about }}</p>
    <details open data-part="import"><summary>{{ t("info.import") }}</summary>
      <dl><dt>{{ t("info.name") }}</dt><dd><code>{{ name }}</code><small v-if="used && inSong && !used.changes.length">{{ t("info.inSong") }}</small></dd><dt>{{ t("info.id") }}</dt><dd><code>{{ it.id }}</code></dd></dl>
      <div v-if="line" class="line"><code>{{ line }}</code><button type="button" @click="copy(line)">{{ t("info.copy") }}</button><button v-if="inSong && used?.changes.length && !it.off" type="button" @click="add">{{ t("info.add") }}</button></div>
      <p v-else-if="it.own">{{ t("info.noImport") }}</p>
    </details>
    <details v-if="it.guide" data-part="guide"><summary>{{ t("info.guide") }}</summary><GuideText :text="it.guide" /></details>
    <details v-for="p in parts" :key="p.key" :data-part="p.key"><summary>{{ t(`info.${p.key}`) }}<small>{{ p.count }}</small></summary>
      <div class="bar-of">
        <template v-if="p.key === 'parameters'"><input v-model="find" type="search" :placeholder="t('info.find')" :aria-label="t('info.find')" @keydown.enter.prevent /><label><input v-model="moving" type="checkbox" />{{ t("info.moving") }}</label></template>
        <div class="seg" role="group" :aria-label="t('info.view')"><IconButton v-for="v in (['list', 'cards'] as const)" :key="v" small :icon="v" :label="t(`info.${v}`)" :pressed="view === v" :data-view="v" @click="view = v" /></div>
      </div>
      <p v-if="!p.lines.length">{{ t("info.nothing") }}</p>
      <div v-else-if="view === 'list'" class="table" tabindex="0" role="region" :aria-label="t(`info.${p.key}`)"><table>
        <thead><tr><th scope="col">{{ t("info.called") }}</th><th v-for="h in p.heads" :key="h" scope="col">{{ t(`info.${h}`) }}</th><th scope="col">{{ t("info.text") }}</th><th v-if="p.key === 'parameters'"><span class="sr">{{ t("info.copy") }}</span></th></tr></thead>
        <tbody><tr v-for="l in p.lines" :key="l.name" :data-line="l.name"><th scope="row"><code>{{ l.name }}</code><small v-if="l.label">{{ l.label }}</small></th><td v-for="(c, i) in l.cells" :key="i">{{ c }}</td><td class="text">{{ l.text }}</td><td v-if="p.key === 'parameters'"><IconButton v-if="l.copy" small icon="copy" :label="t('info.copyOf', { text: l.copy })" @click="copy(l.copy)" /></td></tr></tbody>
      </table></div>
      <template v-else><div v-for="l in p.lines" :key="l.name" class="card-of" :data-line="l.name"><div><code>{{ l.name }}</code> {{ l.label }}<small v-if="told(p, l)">{{ told(p, l) }}</small><small v-if="l.text">{{ l.text }}</small></div><IconButton v-if="l.copy" small icon="copy" :label="t('info.copyOf', { text: l.copy })" @click="copy(l.copy)" /></div></template>
    </details>
    <details data-part="details"><summary>{{ t("info.details") }}</summary><dl><template v-for="[key, value] in it.facts" :key="key"><dt>{{ key }}</dt><dd><a v-if="/^https:/.test(value)" :href="value" target="_blank" rel="noopener noreferrer">{{ value }}</a><template v-else>{{ value }}</template></dd></template></dl></details>
    <details v-if="it.licenses" data-part="licenses"><summary>{{ t("licenses.title") }}</summary><LicenseList :list="it.licenses" /></details>
    <p v-if="it.problem" class="bad">{{ it.problem }}</p>
    <p class="said" role="status">{{ copied }}</p>
  </div>
</template>
