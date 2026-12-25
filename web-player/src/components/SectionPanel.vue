<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { setBars, setBase } from "../edit/structure.ts";
import { itemOf, putItem } from "../edit/settings.ts";
import { append, replace, textOf } from "../edit/text.ts";
import { sectionOf, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import FormField from "./FormField.vue";
import FragmentEditor from "./FragmentEditor.vue";
import { said, useActions } from "./actions.ts";

/** What a section has besides its clips. */
const { t } = useI18n(), desk = useDesk(), actions = useActions(), node = computed(() => { try { return sectionOf(desk.file, desk.section); } catch { return null; } });
const find = (f: Parameters<typeof sectionOf>[0]) => sectionOf(f, desk.section), tempo = computed(() => { const i = node.value && itemOf(node.value, "tempo"); return i?.kind === "automation" ? i : null; });
/** One line from a tempo to another one is two fields. Others are text. */
const line = computed(() => { const v = tempo.value?.value; if (!v) return { from: "", to: "" }; if (v.kind !== "curve") return { from: textOf(desk.source, v), to: "" }; const [bar] = v.items, p = v.items.length === 1 && bar.kind === "tail" && bar.items.length === 1 ? bar.items[0] : null; return p?.kind === "point" && !p.ease ? { from: textOf(desk.source, p.level), to: textIn(desk.source, p.goal) } : null; });
const setTempo = (from: string, to: string) => desk.edit((s, f) => { const now = itemOf(find(f), "tempo"); if (!from) return putItem(s, find(f), "tempo", null); const text = to ? `tempo { ${from} -> ${to} }` : `tempo: ${from}`; return now ? replace(now, text) : append(s, find(f), text); });
const words = computed(() => node.value?.items.filter((i) => i.kind === "words") ?? []), lets = computed(() => node.value?.items.filter((i) => i.kind === "let") ?? []), singers = computed(() => node.value?.items.flatMap((i) => (i.kind === "part" && !desk.laned.get(i.name.text) ? [i.name.text] : [])) ?? []);
async function sing(e: Event) { const s = e.target as HTMLSelectElement, track = s.value; s.value = ""; if (!track) return; const n = words.value.filter((w) => w.target.text === `${track}.lyrics` || w.target.text === track).length; await desk.edit((a, f) => append(a, find(f), `${track}.lyrics ${n ? `${n + 1} ` : ""}{ alignment: prefix "ら" }`), said("lyricsAdded", { track })); }
async function newLet() { const names = new Set(lets.value.map((l) => l.name.text)); let n = 1; while (names.has(`v${n}`)) n++; const name = await actions.askName(t("definitions.onlyHere", { section: desk.section }), `v${n}`); if (name) await desk.edit((s, f) => append(s, find(f), `let ${name} = notes { @8 c4 e g c5 }`)); }
const songTempo = computed(() => String(desk.song?.tempo[0]?.a ?? 120));
</script>

<template>
  <div v-if="node" class="panel cols">
    <section class="card"><h3>{{ t("section.settings", { name: desk.section }) }}</h3>
      <FormField :label="t('ask.name')" :value="desk.section" @change="$event && actions.renameTo('section', desk.section, $event)" />
      <FormField v-if="!node.base" :label="t('section.bars')" :value="node.bars ? String(node.bars) : ''" type="number" :hint="t('section.asLong', { n: desk.barsOf(desk.section) })" @change="desk.edit((s, f) => setBars(s, find(f), $event ? Math.round(Number($event)) : null))" />
      <FormField :label="t('section.base')" :value="node.base?.text ?? ''" :options="[{ value: '', label: t('field.none') }, ...desk.sections.filter((s) => s !== desk.section)]" @change="desk.edit((s, f) => setBase(s, find(f), $event))" />
      <template v-if="line"><FormField :label="t('song.tempo')" :value="line.from" :hint="t('section.asSong', { value: songTempo })" unit="BPM" @change="setTempo($event ?? '', line!.to)" /><FormField :label="t('section.tempoEnd')" :value="line.to" :hint="t('section.same')" unit="BPM" @change="setTempo(line!.from || songTempo, $event ?? '')" /></template>
      <FragmentEditor v-else :at="tempo!" :label="t('song.tempo')" :source="desk.source" drop />
      <FormField :label="t('song.meter')" :value="(() => { const i = itemOf(node, 'meter'); return i && 'value' in i ? textOf(desk.source, i.value) : ''; })()" :hint="t('section.asSong', { value: '' })" @change="desk.edit((s, f) => putItem(s, find(f), 'meter', $event))" />
    </section>
    <section class="card"><h3>{{ t("section.lyrics") }}</h3><p class="dim">{{ t("section.lyricsHint") }}</p>
      <FragmentEditor v-for="w in words" :key="w.from" :at="w" :label="`${w.target.text}${w.verse ? ` ${w.verse}` : ''}`" :source="desk.source" drop />
      <select :aria-label="t('section.addLyrics')" @change="sing"><option value="">＋ {{ t("section.addLyrics") }}</option><option v-for="s in singers" :key="s">{{ s }}</option></select>
    </section>
    <section class="card"><h3>{{ t("definitions.here") }}</h3><FragmentEditor v-for="l in lets" :key="l.from" :at="l" :label="`$${l.name.text}`" :source="desk.source" /><button type="button" @click="newLet">＋ {{ t("definitions.make") }}</button></section>
  </div>
</template>
