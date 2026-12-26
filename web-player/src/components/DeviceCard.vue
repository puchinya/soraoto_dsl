<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { File } from "../../../engine/compiler/ast.ts";
import type { Device } from "../../../engine/compiler/song.ts";
import { library, session } from "../core/page.ts";
import { effectsOf, moveEffect, removeEffect, soundOf } from "../edit/mix.ts";
import { textOf } from "../edit/text.ts";
import { channelOf, textIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import IconButton from "./IconButton.vue";
import ParameterControl from "./ParameterControl.vue";
import { said, useActions } from "./actions.ts";
import { hear } from "./listen.ts";
import PluginScreen from "./plugin/PluginScreen.vue";
import PresetPicker from "./plugin/PresetPicker.vue";
import { type DeviceNode, usePanel } from "./plugin/usePanel.ts";

/** A sound, or an effect with its place in the row. */
const { channel, device, index = null, count = 0 } = defineProps<{ channel: string; device: Device; index?: number | null; count?: number }>();
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), plain = ref(false), all = ref(false), large = ref(false), zoom = ref(1);
const find = (file: File): DeviceNode | undefined => { const c = channelOf(file, channel); return (index === null ? soundOf(c) : effectsOf(c)[index]) as DeviceNode | undefined; };
const node = computed(() => { try { return find(desk.file); } catch { return undefined; } }), entry = computed(() => { const known = files.catalog[device.name]; return known?.module === device.module ? known : desk.song && session.state.made?.plugins?.get(device.module) || undefined; });
const { panel, view, params, shown, preset } = usePanel(computed(() => ({ channel, device, index, entry: entry.value, node: node.value, find, color: desk.color(channel) })));
/** Its own screen, or the usual one with every parameter. */
const own = computed(() => !!panel.value?.package.screen && !view.value.broken), reason = computed(() => view.value.broken ?? panel.value?.package.problem);
const MOST = 12, usable = computed(() => entry.value?.parameters.filter((p) => !p.hidden) ?? []), parameters = computed(() => (all.value || own.value ? usable.value : usable.value.filter((p, i) => i < MOST || shown.text(p.path))));
function about() { const a = entry.value!.about!, guide = panel.value?.package.guide; void desk.ask({ title: `${a.name} ${a.version}`, text: [a.vendor, a.description, a.homepage, guide].filter(Boolean).join("\n\n"), ok: t("screen.close"), fields: [] }); }
async function keep() {
  const n = node.value;
  if (!n || n.kind === "ref") return;
  const name = await actions.askName(t("sound.keep"), device.preset?.replaceAll("_", " ") ?? device.name);
  if (name) { await library.keepSound({ name, plugin: device.name, text: textOf(desk.source, n) }); session.say("ok", "said.soundKept", { name }); }
}
const remove = () => desk.edit((s, f) => removeEffect(s, f, channel, index!), said("removed", { name: device.name })), shift = (by: number) => desk.edit((s, f) => moveEffect(s, channelOf(f, channel), index!, index! + by));
</script>

<template>
  <section class="dev" :class="{ found: index !== null && desk.effect === index, large }" :style="{ '--ui-solid': desk.color(channel) }" @keydown.esc="large = false" :data-effect="index ?? 'sound'" :aria-label="device.name">
    <header><span v-if="index !== null" class="num">{{ index + 1 }}</span><h3>{{ device.name }}</h3>
      <PresetPicker v-if="panel" @preset="preset" />
      <span class="sp" />
      <button v-if="own" type="button" :aria-pressed="plain" @click="plain = !plain">{{ t("screen.usual") }}</button>
      <button v-else-if="usable.length > MOST" type="button" @click="all = !all">{{ all ? t("sound.main") : t("sound.all", { n: usable.length }) }}</button>
      <select v-if="large" v-model.number="zoom" :aria-label="t('screen.zoom')"><option v-for="z in [1, 1.25, 1.5, 2]" :key="z" :value="z">{{ z * 100 }}%</option></select>
      <button v-if="own" type="button" :aria-pressed="large" @click="large = !large">{{ large ? t("screen.small") : t("screen.large") }}</button>
      <IconButton v-if="entry?.about" small icon="info" :label="t('screen.about', { name: device.name })" @click="about" />
      <IconButton small icon="listen" :label="t('plugins.listen')" @click="hear.device(textIn(desk.source, node), device.name)" /><IconButton small icon="add" :label="t('sound.keep')" @click="keep" />
      <template v-if="index !== null"><IconButton small icon="up" :label="t('sound.before')" :disabled="!index" @click="shift(-1)" /><IconButton small icon="down" :label="t('sound.after')" :disabled="index === count - 1" @click="shift(1)" /><IconButton small icon="trash" :label="t('menu.remove', { name: device.name })" @click="remove" /></template>
      <button v-else type="button" @click="desk.browse('instrument')">{{ t("sound.other") }}</button>
    </header>
    <p v-if="!entry" class="dim">{{ t("sound.outside") }}</p>
    <template v-else-if="panel">
      <p v-if="reason" class="ui-note warning" role="alert">{{ t("screen.failed", { reason }) }} <button v-if="view.broken" type="button" @click="panel.retry()">{{ t("screen.again") }}</button></p>
      <div v-if="own && !plain" :style="{ zoom: large ? zoom : 1 }"><PluginScreen :key="device.name" /></div>
      <div v-else class="ks"><ParameterControl v-for="q in parameters" :key="q.path" :parameter="q" :name="shown.label(q)" :value="params[q.path]" :text="shown.text(q.path)" :color="desk.color(channel)" :off="q.readOnly" @put="shown.put({ [q.path]: $event })" @number="shown.put({ [q.path]: $event })" @move="shown.move({ [q.path]: $event })" @calm="session.calm()" @contextmenu.prevent="shown.menu($event, q.path)" /></div>
    </template>
  </section>
</template>
