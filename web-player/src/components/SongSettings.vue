<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { SCALE_NAMES } from "../../../engine/compiler/chords.ts";
import type * as A from "../../../engine/compiler/ast.ts";
import { INFO } from "../../../engine/compiler/song.ts";
import { type PluginRow, goodId, importPath } from "../core/plugin/plugins.ts";
import { importPlugin, pluginIn } from "../edit/definitions.ts";
import { putIn, putSong } from "../edit/settings.ts";
import { type Step, steps } from "../edit/structure.ts";
import { insert, strike, textOf } from "../edit/text.ts";
import { songSetting, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import FormField from "./FormField.vue";
import IconButton from "./IconButton.vue";
import { said, useActions } from "./actions.ts";
import { NOTES } from "./words.ts";

/** What stands outside of tracks and sections. */
const { t } = useI18n(), desk = useDesk(), actions = useActions();
const value = (name: string) => songSetting(desk.file, name)?.value, text = (name: string) => textIn(desk.source, value(name)), put = (name: string) => (v: string | null) => desk.edit((s, f) => putSong(s, f, name, v));
const words = (name: string) => { const v = value(name); return v?.kind === "string" ? v.value : ""; }, key = computed(() => { const [note = "", scale = "major"] = text("key").split("."); return { note, scale }; });
const formats = [{ value: "wav", label: "WAV" }, { value: "flac", label: "FLAC" }, { value: "wavpack", label: "WavPack" }], normalizes = computed(() => [{ value: "off", label: t("song.normalizeOff") }, { value: "overload_only", label: t("song.normalizeOverload") }, { value: "on", label: t("song.normalizeOn") }]), dithers = computed(() => [{ value: "tpdf", label: t("song.ditherTpdf") }, { value: "none", label: t("song.ditherNone") }]), taps = computed(() => [{ value: "post_fader", label: t("export.post") }, { value: "pre_fader", label: t("export.pre") }, { value: "pre_effects", label: t("export.source") }]), RATES = ["44.1khz", "48khz", "88.2khz", "96khz"], DEPTHS = ["16bit", "24bit", "32bit"], usual = (list: string[]) => [{ value: "", label: t("field.usual") }, ...list];
// The order
const order = computed(() => steps(desk.source, desk.file)), argument = (s: Step, name: string) => new RegExp(`(?:^|,)\\s*${name}:\\s*([^,]+)`).exec(s.args ?? "")?.[1].trim() ?? "";
const setArgument = (i: number, name: string, v: string | null) => actions.order((l) => l.map((s, n) => { if (n !== i) return s; const all = ["key", "lyrics"].map((k) => [k, k === name ? v ?? "" : argument(s, k)]).filter(([, x]) => x); return { name: s.name, from: s.from, ...(all.length && { args: all.map(([k, x]) => `${k}: ${x}`).join(", ") }) }; }));
const change = (i: number, name: string | null) => name && actions.order((l) => l.map((s, n) => (n === i ? { ...s, name } : s))), shift = (i: number, by: number) => actions.order((l) => { const n = [...l]; n.splice(i + by, 0, ...n.splice(i, 1)); return n; });
async function append(e: Event) { const s = e.target as HTMLSelectElement, name = s.value; s.value = ""; if (name) await actions.order((l) => [...l, { name }], said("appended", { name })); }
// Files
const renders = computed(() => desk.file.items.filter((i) => i.kind === "render")), midi = computed(() => desk.file.items.find((i) => i.kind === "export")), plugins = computed(() => desk.file.items.filter((i) => i.kind === "import" && i.plugin) as Extract<A.Top, { kind: "import" }>[]), modules = computed(() => desk.file.items.filter((i) => i.kind === "import" && !i.plugin) as Extract<A.Top, { kind: "import" }>[]);
const inside = (settings: A.Settings, name: string) => { const s = settings.items.find((i) => i.kind === "setting" && i.name.text === name); return s?.kind === "setting" ? textOf(desk.source, s.value) : ""; }, putInside = (settings: A.Settings, name: string) => (v: string | null) => desk.edit((s) => putIn(s, settings, name, v));
const end = (what: string) => desk.edit((s) => insert(s.trimEnd().length, `\n\n${what}`));
function newRender() { const names = new Set(renders.value.map((r) => r.name.text)); let name = "Main", n = 2; while (names.has(name)) name = `Main${n++}`; void end(`render ${name} {\n  format: wav\n}`); }
const files = useLibrary(), installed = computed(() => files.plugins.filter((p) => p.origin === "user" && !p.gone && !p.off)), known = (id: string | undefined) => installed.value.find((p) => p.plugin === id)?.name;
const addInstalled = (p: PluginRow) => desk.edit((s, f) => importPlugin(s, f, { plugin: p.plugin, name: p.name, path: importPath(p) }, Object.keys(files.catalog)).changes);
const plugin = ref(""), place = ref("");
/** An ID stands as it is, and a place in quotes. */
const written = (v: string) => (goodId(v) && !/\.(?:wasm|soraotoplug|soraotobundle)$/.test(v) ? v : JSON.stringify(v));
async function addPlugin() { if (await desk.edit(() => insert(0, `import plugin ${plugin.value.trim()} from ${written(place.value.trim())}\n`))) plugin.value = place.value = ""; }
</script>

<template>
  <div class="panel cols song">
    <section class="card"><h3>{{ t("song.label") }}</h3>
      <FormField :label="t('song.title')" :value="words('title')" @change="put('title')($event && JSON.stringify($event))" /><FormField :label="t('song.tempo')" :value="text('tempo')" hint="120" unit="BPM" @change="put('tempo')($event)" /><FormField :label="t('song.meter')" :value="text('meter')" hint="4/4" @change="put('meter')($event)" />
      <FormField :label="t('song.key')" :value="key.note" :options="[{ value: '', label: t('field.none') }, ...NOTES]" @change="put('key')($event && `${$event}.${key.scale}`)" /><FormField :label="t('song.scale')" :value="key.scale" :off="!key.note" :options="SCALE_NAMES.map((s) => ({ value: s, label: t(`scales.${s}`) }))" @change="$event && put('key')(`${key.note}.${$event}`)" />
      <FormField :label="t('song.tuning')" :value="text('tuning')" hint="440hz" @change="put('tuning')($event)" /><FormField :label="t('song.rate')" :value="text('sample_rate')" :options="usual(RATES)" @change="put('sample_rate')($event)" /><FormField :label="t('song.depth')" :value="text('bit_depth')" :options="usual(DEPTHS)" @change="put('bit_depth')($event)" />
    </section>
    <section class="card"><h3>{{ t("song.info") }}</h3><p class="dim">{{ t("song.infoAbout") }}</p>
      <FormField v-for="n in INFO" :key="n" :label="t(`song.${n}`)" :value="words(n)" @change="put(n)($event && JSON.stringify($event))" />
    </section>
    <section class="card wide-card"><h3>{{ t("order.title") }}</h3><p class="dim">{{ t("order.about") }}</p>
      <div v-for="(s, i) in order" :key="i" class="ar"><small class="dim">{{ i + 1 }}</small><FormField :label="t('order.nth', { n: i + 1 })" :value="s.name" :options="desk.sections" @change="change(i, $event)" /><FormField :label="t('order.key')" :value="argument(s, 'key')" hint="0" @change="setArgument(i, 'key', $event)" /><FormField :label="t('order.lyrics')" :value="argument(s, 'lyrics')" hint="1" @change="setArgument(i, 'lyrics', $event)" />
        <IconButton small icon="up" :label="t('menu.up')" :disabled="!i" @click="shift(i, -1)" /><IconButton small icon="down" :label="t('menu.down')" :disabled="i === order.length - 1" @click="shift(i, 1)" /><IconButton small icon="close" :label="t('order.drop')" :disabled="order.length < 2" @click="actions.order((l) => l.filter((_, n) => n !== i))" /></div>
      <select :aria-label="t('section.append')" @change="append"><option value="">＋ {{ t("section.append") }}</option><option v-for="s in desk.sections" :key="s">{{ s }}</option></select>
    </section>
    <section class="card"><h3>{{ t("song.audio") }}</h3>
      <div v-for="r in renders" :key="r.from" class="mc"><div class="da"><b>{{ r.name.text }}</b><span class="sp" /><IconButton small icon="trash" :label="t('menu.remove', { name: r.name.text })" @click="desk.edit((s) => strike(s, r))" /></div><div class="fgr"><FormField :label="t('export.format')" :value="inside(r.settings, 'format') || 'wav'" :options="formats" @change="putInside(r.settings, 'format')($event)" /><FormField :label="t('song.rate')" :value="inside(r.settings, 'sample_rate')" :options="usual(RATES)" @change="putInside(r.settings, 'sample_rate')($event)" /><FormField :label="t('song.depth')" :value="inside(r.settings, 'bit_depth')" :options="usual(DEPTHS)" @change="putInside(r.settings, 'bit_depth')($event)" /><FormField :label="t('song.normalize')" :value="inside(r.settings, 'normalize') || 'off'" :options="normalizes" @change="putInside(r.settings, 'normalize')($event)" /><FormField :label="t('song.dither')" :value="inside(r.settings, 'dither') || 'tpdf'" :options="dithers" @change="putInside(r.settings, 'dither')($event)" /><FormField :label="t('song.tail')" :value="inside(r.settings, 'tail_limit')" hint="10s" @change="putInside(r.settings, 'tail_limit')($event)" /><FormField :label="t('song.stems')" :value="inside(r.settings, 'tracks')" :hint="t('song.stemsNone')" @change="putInside(r.settings, 'tracks')($event)" /><FormField v-if="inside(r.settings, 'tracks') || inside(r.settings, 'tap')" :label="t('export.tap')" :value="inside(r.settings, 'tap') || 'post_fader'" :options="taps" @change="putInside(r.settings, 'tap')($event)" /></div></div>
      <button type="button" @click="newRender">＋ {{ t("song.newRender") }}</button>
    </section>
    <section class="card"><h3>{{ t("song.midi") }}</h3>
      <template v-if="midi"><FormField :label="t('song.midiTracks')" :value="inside(midi.settings, 'tracks')" :hint="t('song.midiAll')" @change="putInside(midi.settings, 'tracks')($event)" /><FormField label="PPQ" :value="inside(midi.settings, 'ppq')" hint="960" @change="putInside(midi.settings, 'ppq')($event)" /><FormField label="MPE" :value="inside(midi.settings, 'mpe')" :options="usual(['auto', 'on', 'off'])" @change="putInside(midi.settings, 'mpe')($event)" /><button type="button" @click="desk.edit((s) => strike(s, midi!))">{{ t("song.noMidi") }}</button></template>
      <button v-else type="button" @click="end('export midi {\n  ppq: 960\n}')">＋ {{ t("song.newMidi") }}</button>
    </section>
    <section class="card"><h3>{{ t("modules.title") }}</h3><p class="dim">{{ t("modules.hint") }}</p><div v-for="m in modules" :key="m.from" class="da"><code>{{ m.file.value }}</code><span class="sp" /><button type="button" @click="desk.edit((s) => strike(s, m))">{{ t("fragment.remove") }}</button></div></section>
    <section class="card"><h3>{{ t("song.plugins") }}</h3><p class="dim">{{ t("song.pluginsHint") }}</p><div v-for="p in plugins" :key="p.from" class="da"><b>{{ p.plugin!.text }}</b><span v-if="known(pluginIn(p))">{{ known(pluginIn(p)) }}</span><code v-else>{{ p.file.value }}</code><span class="sp" /><button type="button" @click="desk.edit((s) => strike(s, p))">{{ t("fragment.remove") }}</button></div>
      <div v-if="installed.some((p) => !plugins.some((i) => pluginIn(i) === p.plugin))" class="da"><button v-for="p in installed.filter((p) => !plugins.some((i) => pluginIn(i) === p.plugin))" :key="p.id" type="button" @click="addInstalled(p)">＋ {{ p.name }}</button></div>
      <form class="da" @submit.prevent="addPlugin"><input v-model="plugin" :placeholder="t('song.pluginName')" :aria-label="t('song.pluginName')" /><input v-model="place" placeholder="./plugins/x.wasm" :aria-label="t('song.pluginPlace')" /><button :disabled="!plugin.trim() || !place.trim()">{{ t("ask.add") }}</button></form></section>
  </div>
</template>
