<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type * as A from "../../../engine/compiler/ast.ts";
import { FAMILIES } from "../../../engine/compiler/performance.ts";
import type { Device } from "../../../engine/compiler/song.ts";
import { session } from "../core/page.ts";
import { applyMacro } from "../edit/definitions.ts";
import { groupOf, setGroup, setOutput, shareSound, useShared } from "../edit/mix.ts";
import { itemOf, numberText, putBlock, putIn, putItem } from "../edit/settings.ts";
import { addBus, freshName, setBase } from "../edit/structure.ts";
import { append, insert, replace, strike, textOf } from "../edit/text.ts";
import { type Channel, type Song, channelOf, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import FormField from "./FormField.vue";
import IconButton from "./IconButton.vue";
import MacroStages from "./MacroStages.vue";
import { said, useActions } from "./actions.ts";
import { paramLabel, wordFor } from "./parameters.ts";

/** What a track has besides its sound, its effects and its connections. */
const { t, te } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), node = computed(() => { try { return channelOf(desk.file, desk.channel); } catch { return null; } });
const find = (f: Song) => channelOf(f, desk.channel), mixed = computed(() => desk.song?.channels.find((c) => c.name === desk.channel)), track = computed(() => desk.song?.tracks.find((x) => x.name === desk.channel));
const valueOf = (c: Channel | null, key: string) => { const i = c && itemOf(c, key); return i && "value" in i ? i.value as A.Value | A.Settings : undefined; }, text = (key: string) => textIn(desk.source, valueOf(node.value, key)), put = (key: string) => (v: string | null) => desk.edit((s, f) => putItem(s, find(f), key, v));
const onOff = computed(() => [{ value: "", label: t("field.usual") }, { value: "true", label: t("field.on") }, { value: "false", label: t("field.off") }]);
const inside = (settings: A.Settings | undefined, key: string) => { const s = settings?.items.find((i) => i.kind === "setting" && i.name.text === key); return s?.kind === "setting" ? textOf(desk.source, s.value) : ""; };
// Groups and shared sounds
const groups = computed(() => desk.channels.filter((c) => c.kind === "group").map((c) => c.name)), group = computed(() => groupOf(desk.file, desk.channel)?.name.text ?? "");
async function toGroup(v: string | null) { const name = v === "*" ? await actions.askName(t("track.newGroup"), "Group", actions.tried((n) => setGroup(desk.source, desk.file, desk.channel, n))) : v; if (name !== undefined) await desk.edit((s, f) => setGroup(s, f, desk.channel, name)); }
const instruments = computed(() => desk.channels.filter((c) => c.kind === "instrument").map((c) => c.name)), shared = computed(() => (track.value?.shared ? track.value.channel ?? "" : ""));
async function toShared(v: string | null) {
  if (v === "*") { const name = await actions.askName(t("track.share"), `${desk.channel}Sound`, actions.tried((n) => shareSound(desk.source, desk.file, desk.channel, n))); if (name) await desk.edit((s, f) => shareSound(s, f, desk.channel, name), said("soundShared", { name })); return; }
  if (v) { const name = desk.channel; await actions.changeSound((s, f) => useShared(s, f, name, v), name, v, true); return; }
  // The track gets the sound of its own back that the shared one has.
  await desk.edit((s, f) => { const from = valueOf(channelOf(f, shared.value), "sound"); return from ? putItem(s, find(f), "sound", textOf(s, from)) : []; });
}
// Outputs of the instrument beside the main one
const entry = (d?: Device) => { const known = d && files.catalog[d.name]; return known?.module === d?.module ? known : d && session.state.made?.plugins?.get(d.module); };
const outputs = computed(() => (shared.value ? [] : entry(mixed.value?.sound)?.outputs ?? [])), places = computed(() => ["bus", "group"].flatMap((kind) => desk.channels.filter((c) => c.kind === kind).map((c) => c.name)));
async function lead(o: { path: string; name: string }, v: string | null) {
  const made = (n: string) => (s: string, f: Song) => [...setOutput(s, find(f), o.path, n), ...addBus(s, f, n)], name = v === "*" ? await actions.askName(t("track.newBus"), freshName(desk.file, o.name.replace(/[^A-Za-z0-9]/g, "") || "Bus", "channel"), actions.tried((n) => made(n)(desk.source, desk.file))) : v || null;
  if (name !== undefined) await desk.edit(v === "*" ? made(name!) : (s, f) => setOutput(s, find(f), o.path, name));
}
// How it is played
const performance = computed(() => valueOf(node.value, "performance") as A.Value | undefined), family = computed(() => (performance.value ? textOf(desk.source, performance.value.kind === "component" ? performance.value.path : performance.value) : "note") as keyof typeof FAMILIES);
const setFamily = (v: string | null) => put("performance")(!v || v === "note" ? null : v === "bowed_string" ? "bowed_string { tuning: [e5, a4, d4, g3] }" : v);
const setOption = (key: string, kind: unknown, v: string | null) => desk.edit((s, f) => { const p = valueOf(find(f), "performance") as A.Value, value = v !== null && (kind === "language" || kind === "string") && !v.startsWith('"') ? JSON.stringify(v) : v; return p.kind === "component" ? putIn(s, p.settings, key, value, p) : value === null ? [] : insert(p.to, ` { ${key}: ${value} }`); });
const human = computed(() => { const i = node.value && itemOf(node.value, "humanize"); return i?.kind === "humanize" ? i.settings : undefined; }), calls = computed(() => { const i = node.value && itemOf(node.value, "apply"); return i?.kind === "apply" ? i.calls : []; });
// Modulation
const modulations = (c: Channel) => (c.items as A.MixItem[]).flatMap((i) => (i.kind === "modulations" ? i.items.filter((m): m is A.Modulation => m.kind === "modulation") : [])), moves = computed(() => (node.value ? modulations(node.value) : []));
const isLfo = (m: A.Modulation) => m.settings.items.some((i) => i.kind === "setting" && i.name.text === "lfo"), holder = (m: A.Modulation) => { if (isLfo(m)) return m.settings; const e = m.settings.items.find((i) => i.kind === "setting" && i.name.text === "envelope"); return e?.kind === "setting" && e.value.kind === "settings" ? e.value : m.settings; };
const targets = computed(() => { const c = mixed.value; return c ? [...(c.sound ? [{ at: "sound", d: c.sound, label: t("mixer.instrument") }] : []), ...c.effects.map((d) => ({ at: `effects.${d.name}`, d, label: d.name }))].flatMap(({ at, d, label }) => (files.catalog[d.name]?.parameters ?? []).filter((q) => q.type === "float").map((q) => ({ path: `${at}.${q.path}`, label: `${label} › ${paramLabel(q.path)}`, q }))) : []; });
async function modulate(e: Event) {
  const el = e.target as HTMLSelectElement, target = targets.value.find((x) => x.path === el.value);
  el.value = "";
  if (!target) return;
  const { q, path } = target, line = `${path}: ${numberText(q.unit === "hz" ? 500 : (q.max - q.min) / 10, q.unit)} { lfo: sine  rate: 1/4 }`;
  await desk.edit((s, f) => { const last = modulations(find(f)).at(-1); return last ? insert(last.to, `\n    ${line}`) : append(s, find(f), `modulate {\n  ${line}\n}`); });
}
const dropModulation = (m: A.Modulation) => desk.edit((s, f) => { const block = (find(f).items as A.MixItem[]).find((i) => i.kind === "modulations" && i.items.some((x) => x.from === m.from)) as A.Span & { items: unknown[] }; return strike(s, block.items.length === 1 ? block : m); });
const putWave = (m: A.Modulation, key: string, v: string | null) => desk.edit((s) => { const h = holder(m), out = putIn(s, h, key, v); return key === "lfo" && v === "sample_hold" && !inside(h, "seed") ? [...out, ...insert(h.to - 1, " seed: 1 ")] : out; });
/** What moves the control. Each kind begins with values that can be heard. */
const SOURCES = { lfo: "lfo: sine  rate: 1/4", envelope: "envelope { attack: 10ms  decay: 200ms  sustain: 0.5  release: 300ms }" }, sources = computed(() => [{ value: "lfo", label: "LFO" }, ...(["track", "instrument"].includes(node.value?.kind ?? "") ? [{ value: "envelope", label: t("track.envelope") }] : [])]);
const putSource = (m: A.Modulation, v: string | null) => desk.edit(() => (v ? replace(m.settings, `{ ${SOURCES[v as keyof typeof SOURCES]} }`) : []));
const WAVES = ["sine", "triangle", "saw", "square", "sample_hold"];
</script>

<template>
  <div v-if="!node" class="empty"><button type="button" class="go" @click="actions.addMasterStrip()">{{ t("sound.addMaster") }}</button></div>
  <div v-else class="panel cols">
    <section class="card"><h3>{{ t("section.settings", { name: desk.channel === "master" ? t("kinds.master") : desk.channel }) }}</h3>
      <FormField v-if="node.kind !== 'master'" :label="t('ask.name')" :value="desk.channel" @change="$event && actions.renameTo('channel', desk.channel, $event)" />
      <template v-if="!shared"><FormField :label="t('mixer.muteWord')" :value="text('mute')" :options="onOff" @change="put('mute')($event)" /><FormField :label="t('mixer.balance')" :value="text('balance')" hint="0 (-1〜1)" @change="put('balance')($event)" /><FormField :label="t('mixer.width')" :value="text('width')" hint="1" @change="put('width')($event)" /></template>
      <FormField v-if="node.kind === 'instrument'" :label="t('track.sameKey')" :value="text('same_key')" :options="[{ value: '', label: t('field.usual') }, { value: 'merge', label: t('track.merge') }, { value: 'independent', label: t('track.independent') }]" @change="put('same_key')($event)" />
      <template v-if="node.kind === 'track'">
        <FormField :label="t('kinds.group')" :value="group" :options="[{ value: '', label: t('field.none') }, ...groups, { value: '*', label: `＋ ${t('track.newGroup')}` }]" @change="toGroup" />
        <FormField :label="t('track.base')" :value="node.base?.text ?? ''" :options="[{ value: '', label: t('field.none') }, ...desk.tracks.filter((x) => x !== desk.channel)]" @change="desk.edit((s, f) => setBase(s, find(f) as A.Track, $event))" />
        <FormField :label="t('track.sharedSound')" :value="shared" :options="[{ value: '', label: t('track.ownSound') }, ...instruments, ...(shared ? [] : [{ value: '*', label: `＋ ${t('track.share')}` }])]" @change="toShared" />
      </template>
    </section>
    <section v-if="desk.linear.has(desk.channel) || actions.canLinear(desk.channel)" id="linearCard" class="card"><h3>{{ t("linear.title") }}</h3><p class="dim">{{ t(desk.linear.has(desk.channel) ? "linear.now" : "linear.convertHint") }}</p><button v-if="!desk.linear.has(desk.channel)" type="button" @click="actions.toLinear(desk.channel)">{{ t("linear.convert") }}</button></section>
    <section v-if="outputs.length" class="card"><h3>{{ t("track.outputs") }}</h3><p class="dim">{{ t("track.outputsHint") }}</p>
      <FormField v-for="o in outputs" :key="o.path" :label="o.name" :value="mixed?.outputs.find((x) => x.output === o.path)?.to ?? ''" :options="[{ value: '', label: t('track.mainOutput') }, ...places, { value: '*', label: `＋ ${t('track.newBus')}` }]" @change="lead(o, $event)" />
    </section>
    <template v-if="node.kind === 'track'">
      <section class="card"><h3>{{ t("track.performance") }}</h3><p class="dim">{{ t("track.performanceHint") }}</p>
        <FormField :label="t('track.family')" :value="family" :options="Object.keys(FAMILIES).map((f) => ({ value: f, label: t(`families.${f}`) }))" @change="setFamily" />
        <FormField v-for="(kind, key) in FAMILIES[family]?.options" :key="key" :label="wordFor('options', String(key))" :value="performance?.kind === 'component' ? inside(performance.settings, String(key)) : ''" :options="Array.isArray(kind) ? [{ value: '', label: t('field.usual') }, ...kind] : undefined" :hint="te(`optionHint.${kind}`) ? t(`optionHint.${kind}`) : t('field.usual')" @change="setOption(String(key), kind, $event)" />
      </section>
      <section class="card"><h3>{{ t("track.human") }}</h3><FormField v-for="k in ['timing', 'velocity', 'seed']" :key="k" :label="wordFor('arguments', k)" :value="inside(human, k)" :hint="{ timing: '3ms', velocity: '0.05', seed: '1' }[k]" @change="desk.edit((s, f) => putBlock(s, find(f), 'humanize', k, $event))" /></section>
      <section class="card"><h3>Macro</h3><p class="dim">{{ t("track.macroHint") }}</p><MacroStages :calls="calls" :add="(x) => (s, f) => applyMacro(s, find(f) as A.Track, x)" /></section>
    </template>
    <section v-if="!shared && (mixed?.sound || mixed?.effects.length)" class="card"><h3>{{ t("track.modulation") }}</h3><p class="dim">{{ t("track.modulationHint") }}</p>
      <div v-for="m in moves" :key="m.from" class="mc"><div class="da"><b>{{ targets.find((x) => x.path === m.target.text)?.label ?? m.target.text }}</b><span class="sp" /><IconButton small icon="trash" :label="t('menu.remove', { name: m.target.text })" @click="dropModulation(m)" /></div>
        <div class="fgr"><FormField :label="t('track.amount')" :value="textOf(desk.source, m.amount)" @change="$event && desk.edit(() => replace(m.amount, $event!))" />
          <FormField :label="t('track.modulator')" :value="isLfo(m) ? 'lfo' : 'envelope'" :options="sources" @change="putSource(m, $event)" />
          <template v-if="isLfo(m)"><FormField :label="t('track.wave')" :value="inside(m.settings, 'lfo')" :options="WAVES.map((w) => ({ value: w, label: t(`waves.${w}`) }))" @change="putWave(m, 'lfo', $event)" /><FormField v-for="k in ['rate', 'phase', 'seed']" :key="k" :label="wordFor('arguments', k)" :value="inside(m.settings, k)" :hint="{ rate: '1/8, 4hz', phase: '0〜1', seed: '1' }[k]" @change="putWave(m, k, $event)" /></template>
          <FormField v-for="k in isLfo(m) ? [] : ['attack', 'decay', 'sustain', 'release']" :key="k" :label="t(`track.${k}`)" :value="inside(holder(m), k)" :hint="k === 'sustain' ? '0〜1' : '100ms'" @change="putWave(m, k, $event)" />
          <FormField v-if="!isLfo(m)" :label="t('track.trigger')" :value="inside(holder(m), 'trigger') === 'single' ? 'single' : ''" :options="[{ value: '', label: t('track.multi') }, { value: 'single', label: t('track.single') }]" @change="putWave(m, 'trigger', $event)" />
        </div></div>
      <select :aria-label="t('track.modulate')" @change="modulate"><option value="">＋ {{ t("track.modulate") }}</option><option v-for="x in targets" :key="x.path" :value="x.path">{{ x.label }}</option></select>
    </section>
  </div>
</template>
