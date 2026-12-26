<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type * as A from "../../../engine/compiler/ast.ts";
import type { File } from "../../../engine/compiler/ast.ts";
import type { Device } from "../../../engine/compiler/song.ts";
import type { Operation } from "../core/session.ts";
import { library, session } from "../core/page.ts";
import { inTurn } from "../edit/check.ts";
import { effectsOf, moveEffect, removeEffect, soundOf } from "../edit/mix.ts";
import { numberText, parameterOf, putParameter } from "../edit/settings.ts";
import { replace, textOf } from "../edit/text.ts";
import { channelOf, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import EqCurve from "./EqCurve.vue";
import IconButton from "./IconButton.vue";
import ParameterControl from "./ParameterControl.vue";
import { said, useActions } from "./actions.ts";
import { hear } from "./listen.ts";
import { MAIN } from "./parameters.ts";

/** A sound, or an effect with its place in the row. */
const { channel, device, index = null, count = 0 } = defineProps<{ channel: string; device: Device; index?: number | null; count?: number }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), all = ref(false);
type Node = A.Component | A.Atom | A.Ref;
const find = (file: File): Node | undefined => { const c = channelOf(file, channel); return (index === null ? soundOf(c) : effectsOf(c)[index]) as Node | undefined; };
const node = computed(() => { try { return find(desk.file); } catch { return undefined; } }), entry = computed(() => files.catalog[device.name]), color = computed(() => desk.color(channel));
const written = (path: string) => (node.value && node.value.kind !== "ref" ? parameterOf(node.value, path).setting : undefined);
const parameters = computed(() => { const e = entry.value; if (!e) return []; if (all.value) return e.parameters; const main = MAIN[device.name] ?? e.parameters.slice(0, 8).map((p) => p.path); return e.parameters.filter((p) => main.includes(p.path) || written(p.path)).sort((a, b) => (main.indexOf(a.path) + 1 || 99) - (main.indexOf(b.path) + 1 || 99)); });
const unitOf = (path: string) => entry.value?.parameters.find((p) => p.path === path);
/** Several settings as one step. */
const operation = (values: Record<string, string | number>): Operation => (source) => inTurn(source, Object.entries(values).map(([path, v]) => (s, f) => { const n = find(f)!, q = unitOf(path), now = n.kind === "ref" ? undefined : parameterOf(n, path).setting; return putParameter(s, n, path, typeof v === "string" ? v : q?.type === "int" ? String(Math.round(v)) : numberText(v, q?.unit, now && textOf(s, now.value))); }));
const put = (values: Record<string, string | number>) => desk.edit(operation(values)), move = (values: Record<string, string | number>) => session.preview(operation(values));
const presets = computed(() => Object.keys(entry.value?.presets ?? {}).sort());
const preset = (name: string) => desk.edit((_, f) => { const n = find(f)!, at = n.kind === "component" ? n.path : n; return replace(at, name ? `${device.name}.${name}` : device.name); });
async function keep() {
  const n = node.value;
  if (!n || n.kind === "ref") return;
  const name = await actions.askName(t("sound.keep"), device.preset?.replaceAll("_", " ") ?? device.name);
  if (name) { await library.keepSound({ name, plugin: device.name, text: textOf(desk.source, n) }); session.say("ok", "said.soundKept", { name }); }
}
const remove = () => desk.edit((s, f) => removeEffect(s, f, channel, index!), said("removed", { name: device.name })), shift = (by: number) => desk.edit((s, f) => moveEffect(s, channelOf(f, channel), index!, index! + by));
</script>

<template>
  <section class="dev" :class="{ found: index !== null && desk.effect === index }" :data-effect="index ?? 'sound'" :aria-label="device.name">
    <header><span v-if="index !== null" class="num">{{ index + 1 }}</span><h3>{{ device.name }}</h3>
      <select v-if="presets.length" :aria-label="t('sound.preset', { name: device.name })" :value="device.preset ?? ''" @change="preset(($event.target as HTMLSelectElement).value)"><option value="">{{ t("sound.plain") }}</option><option v-for="p in presets" :key="p" :value="p">{{ p.replaceAll("_", " ") }}</option></select>
      <span class="sp" />
      <button v-if="entry && device.name !== 'EQ' && entry.parameters.length > parameters.length || all" type="button" @click="all = !all">{{ all ? t("sound.main") : t("sound.all", { n: entry!.parameters.length }) }}</button>
      <IconButton small icon="listen" :label="t('plugins.listen')" @click="hear.device(textIn(desk.source, node), device.name)" /><IconButton small icon="add" :label="t('sound.keep')" @click="keep" />
      <template v-if="index !== null"><IconButton small icon="up" :label="t('sound.before')" :disabled="!index" @click="shift(-1)" /><IconButton small icon="down" :label="t('sound.after')" :disabled="index === count - 1" @click="shift(1)" /><IconButton small icon="trash" :label="t('menu.remove', { name: device.name })" @click="remove" /></template>
      <button v-else type="button" @click="desk.browse('instrument')">{{ t("sound.other") }}</button>
    </header>
    <p v-if="!entry" class="dim">{{ t("sound.outside") }}</p>
    <EqCurve v-else-if="device.name === 'EQ'" :values="device.values" :parameters="entry.parameters" :color="color" @put="put" @move="move" @calm="session.calm()" />
    <div v-else class="ks"><ParameterControl v-for="q in parameters" :key="q.path" :parameter="q" :value="(device.values as Record<string, unknown>)[q.path] ?? q.default" :text="textIn(desk.source, written(q.path)?.value)" :echo="/Delay$/.test(device.name) && ['time', 'left', 'right'].includes(q.path)" :color="color" @put="put({ [q.path]: $event })" @number="put({ [q.path]: $event })" @move="move({ [q.path]: $event })" @calm="session.calm()" /></div>
  </section>
</template>
