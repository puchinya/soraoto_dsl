<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type * as A from "../../../engine/compiler/ast.ts";
import { FAMILIES } from "../../../engine/compiler/performance.ts";
import type { Notes, WrittenNote } from "../edit/notes.ts";
import { textOf } from "../edit/text.ts";
import { walk } from "../edit/tree.ts";
import type { Word } from "../edit/words.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import FormField from "./FormField.vue";
import IconButton from "./IconButton.vue";
import { wordFor } from "./parameters.ts";
import { STRENGTHS } from "./words.ts";

/** Everything that a note may carry, for all the chosen ones at once. Folded, only the button that opens it is left. */
const { notes, change, word } = defineProps<{ notes: WrittenNote[]; change(edit: (n: Notes) => Notes): Promise<boolean>; /** Which note of the chord it is, and which ones there are. */ tone?: { now: string; all: string[] }; /** What it sings, while words are edited. */ word?: Word | null }>();
const emit = defineEmits<{ tone: [name: string | null]; word: [surface: string, reading: string] }>();
const { t, te } = useI18n(), desk = useDesk(), files = useLibrary(), open = computed(() => files.settings.details), list = computed(() => [...new Set(notes)]);
const family = computed(() => desk.song?.tracks.find((x) => x.name === desk.channel)?.family ?? "note");
const kinds = computed(() => ({ gate: "norm", articulation: ["staccato", "legato", "tenuto", "accent"], grace: "pitches", pan: "norm", expression: "norm", pressure: "norm", timbre: "norm", pitch_curve: "curve", ...FAMILIES[family.value].attributes }) as Record<string, string | string[]>);
/** The word and its reading have fields of their own. What a note says for itself stays in sight. */
const fields = computed(() => Object.fromEntries(Object.entries(kinds.value).filter(([key]) => word === undefined || !["lyric", "reading"].includes(key) || value(key))));
/** The attributes of a note, by name. */
const known = computed(() => { const want = new Set(list.value.map((n) => n.from)), out = new Map<number, Map<string, string>>(); walk(desk.file.items, (n) => { if (n.kind !== "note" || !want.has(n.from)) return; const a = (n as unknown as { attributes?: A.Settings }).attributes; out.set(n.from, new Map(a?.items.flatMap((i) => (i.kind === "setting" ? [[i.name.text, textOf(desk.source, i.value)] as const] : [])) ?? [])); }); return out; });
const same = (f: (n: WrittenNote) => string) => { const s = new Set(list.value.map(f)); return s.size === 1 ? [...s][0] : ""; }, value = (key: string) => same((n) => known.value.get(n.from)?.get(key) ?? "");
/** What stands in both fields. Letters that one note cannot sing wait there for their reading. */
const faces = ref({ surface: "", reading: "" });
watch(() => [list.value[0]?.from, word?.text], () => { faces.value = { surface: word?.surface ?? "", reading: word?.reading ?? "" }; }, { immediate: true });
function face(change: Partial<typeof faces.value>) { faces.value = { ...faces.value, ...change }; emit("word", faces.value.surface, faces.value.reading); }
const times = () => list.value.map((n) => n.at);
function put(key: string, text: string | null) {
  const quoted = text !== null && (kinds.value[key] === "string" || kinds.value[key] === "language") && !text.startsWith('"') ? JSON.stringify(text) : text;
  void change((x) => { for (const n of list.value) { const all = new Map(known.value.get(n.from)); if (quoted === null) all.delete(key); else all.set(key, quoted); x.mark([n.at], { attributes: all.size ? `{ ${[...all].map(([k, v]) => `${k}: ${v}`).join("  ")} }` : "" }); } return x; });
}
</script>

<template>
  <aside class="inspector" :class="{ folded: !open }" :aria-label="t('notes.details')">
    <header><b v-if="open">{{ list.length ? (list.length > 1 ? t("notes.many", { n: list.length }) : textOf(desk.source, list[0])) : t("notes.details") }}</b><IconButton small icon="inspector" :label="t('notes.details')" :aria-expanded="open" :pressed="open" @click="desk.setting({ details: !open })" /></header>
    <template v-if="!open" />
    <p v-else-if="!list.length" class="dim">{{ t("notes.choose") }}</p>
    <template v-else>
      <p v-if="word?.kind === 'hold'" class="dim">{{ t("singing.holds") }}</p>
      <template v-else-if="word !== undefined"><FormField :label="t('singing.surface')" :value="faces.surface" :hint="t('singing.silent')" @change="face({ surface: $event ?? '' })" /><FormField :label="t('singing.reading')" :value="faces.reading" :hint="faces.surface" @change="face({ reading: $event ?? '' })" /></template>
      <FormField v-if="tone" :label="t('notes.tone')" :value="tone.now" :options="[{ value: '', label: t('tones.none') }, ...tone.all.map((x) => ({ value: x, label: t(`tones.${x}`) }))]" @change="emit('tone', $event)" />
      <FormField :label="t('notes.strength')" :value="same((n) => n.strength)" :options="[{ value: '', label: t('field.usual') }, ...STRENGTHS.map((s) => ({ value: s, label: t(`strength.${s.slice(1)}`) }))]" @change="change((n) => n.mark(times(), { strength: $event ?? '' }))" />
      <FormField :label="t('notes.mark')" :value="same((n) => n.mark)" :options="[{ value: '', label: t('field.none') }, { value: '>', label: t('notes.accent') }, { value: `'`, label: t('notes.staccato') }]" @change="change((n) => n.mark(times(), { mark: $event ?? '' }))" />
      <FormField v-for="(kind, key) in fields" :key="key" :label="wordFor('attributes', key)" :value="value(key)" :options="Array.isArray(kind) ? [{ value: '', label: t('field.usual') }, ...kind.map((k) => ({ value: k, label: wordFor('attributes', k) }))] : undefined" :hint="te(`attributeHint.${key}`) ? t(`attributeHint.${key}`) : kind === 'norm' ? '0〜1' : ''" @change="put(key, $event)" />
    </template>
  </aside>
</template>
