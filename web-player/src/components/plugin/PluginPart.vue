<script setup lang="ts">
import { computed, inject, onErrorCaptured, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import type { Argument, Part, Said, Step } from "../../../../engine/ui/screen.ts";
import ParameterControl from "../ParameterControl.vue";
import { human, scaleOf, valueLabel } from "../parameters.ts";
import EnvelopePart from "./EnvelopePart.vue";
import FilesPart from "./FilesPart.vue";
import FilterCurve from "./FilterCurve.vue";
import PluginCanvas from "./PluginCanvas.vue";
import PresetPicker from "./PresetPicker.vue";
import XyPad from "./XyPad.vue";
import { SHOWN, colorOf, frameOf, styleOf } from "./context.ts";

/** One part of a screen with everything inside of it (spec §69.4, §69.5). */
defineOptions({ name: "PluginPart" });
const { part, layered = false } = defineProps<{ part: Part; layered?: boolean }>();
const { t } = useI18n(), s = inject(SHOWN)!, { panel, view, params } = s;
const set = computed(() => (part.kind === "part" ? part.settings : {})), kids = computed(() => (part.kind === "part" ? part.children.filter((c) => !(c.kind === "part" && ["menu", "band"].includes(c.name))) : []));
const target = computed(() => (part.kind === "part" ? part.targets[0] : undefined));
const q = computed(() => (target.value !== undefined && part.kind === "part" && !["files", "progress", "graph", "canvas", "label", "note", "image", "link"].includes(part.name) ? s.parameter(target.value) : undefined));
const style = computed(() => styleOf(part.kind === "part" && ["knob", "slider", "toggle", "meter", "envelope"].includes(part.name) ? { ...set.value, image: "", ...(part.name === "envelope" && { height: "auto" }) } : set.value, s.picture, layered));
const label = computed(() => { const l = set.value.label; return l === undefined || l === false ? undefined : s.say(l as Said); }), bare = computed(() => set.value.label === false), hint = computed(() => (set.value.hint === undefined ? undefined : s.say(set.value.hint as Said)));
const off = computed(() => typeof set.value.enabled === "string" && !params.value[set.value.enabled]), then = computed(() => part.kind === "when" && (view.value, params.value, panel).holds(part.test, s.width.value, s.height.value));
const shown = (path: string) => { const p = s.parameter(path), v = params.value[path]; return typeof v === "number" ? human(v, p.type === "int" ? "int" : p.unit) : typeof v === "string" ? valueLabel(v) : t(v ? "field.on" : "field.off"); };
const place = (path: string) => { const p = s.parameter(path), v = params.value[path]; return typeof v === "number" ? scaleOf({ min: p.min, max: p.max, unit: p.unit }).to(v) : v === true ? 1 : 0; };
const sprite = computed(() => { const url = typeof set.value.image === "string" ? s.picture(set.value.image) : undefined; return url && q.value ? { style: frameOf(url, Number(set.value.frames) || 1, place(q.value.path), part.kind === "part" && part.name === "knob" ? colorOf(set.value.color) : undefined) } : undefined; });
const steps = (list: unknown) => void panel.run(list as Step[]);
const menu = (e: MouseEvent) => {
  if (part.kind !== "part") return;
  const items = part.children.flatMap((c) => (c.kind === "part" && c.name === "menu" ? c.children : [])).flatMap((c) => (c.kind === "part" ? [{ label: s.say(c.settings.label as Said), off: typeof c.settings.enabled === "string" && !params.value[c.settings.enabled], run: () => steps(c.settings.run) }] : []));
  if (!q.value && !items.length) return;
  e.preventDefault(); e.stopPropagation();
  s.menu(e, q.value?.path ?? null, items);
};
/** What a command offers instead of the values of the parameter. */
const options = computed(() => set.value.options as { command: string; args: Argument[] } | undefined);
watchEffect(() => { if (options.value) panel.choices(options.value.command, options.value.args); });
const choices = computed(() => (options.value ? (view.value.choices, params.value, panel.choices(options.value.command, options.value.args)) : undefined));
const host = computed(() => new URL(String(set.value.to)).host), kind = computed(() => String(set.value.kind ?? "")), way = computed(() => String(set.value.orientation ?? ""));
const busy = computed(() => { const list = set.value.run as Step[] | undefined; return !!view.value.running && !!list?.some((x) => "command" in x); });
/** A button that changes what the screen shows is down while that is shown. */
const down = computed(() => { const shows = part.kind === "part" && part.name === "button" ? (set.value.run as Step[]).flatMap((x) => (x.kind === "show" ? [x] : [])) : []; return shows.length ? shows.every((x) => view.value.states[x.state] === x.value) : undefined; });
onErrorCaptured(() => true);
</script>

<template>
  <PluginPart v-for="(c, i) in then ? part.then : part.else" v-if="part.kind === 'when'" :key="`${then}${i}`" :part="c" :layered="layered" />
  <div v-else-if="part.kind === 'tabs'" class="ui-tabs">
    <div role="tablist" class="ui-heads"><button v-for="p in part.pages" :key="p.name" type="button" role="tab" :aria-selected="view.states[part.state] === p.name" @click="panel.show(part.state, p.name)">{{ p.settings.title === undefined ? p.name : s.say(p.settings.title as Said) }}</button></div>
    <template v-for="p in part.pages" :key="p.name"><div v-if="view.states[part.state] === p.name" role="tabpanel" class="ui-column" :style="styleOf(p.settings, s.picture)"><PluginPart v-for="(c, i) in p.children" :key="i" :part="c" /></div></template>
  </div>
  <div v-else-if="['column', 'row', 'grid', 'layer'].includes(part.name)" :class="[`ui-${part.name}`, { still: set.wrap === false }]" :style="{ ...style, ...(part.name === 'grid' && { gridTemplateColumns: `repeat(${set.columns ?? 2},minmax(0,1fr))` }) }"><PluginPart v-for="(c, i) in kids" :key="i" :part="c" :layered="part.name === 'layer'" /></div>
  <fieldset v-else-if="part.name === 'group'" class="ui-group" :style="style"><legend v-if="set.title !== undefined">{{ s.say(set.title as Said) }}</legend><PluginPart v-for="(c, i) in kids" :key="i" :part="c" /></fieldset>
  <span v-else-if="part.name === 'spacer'" class="ui-spacer" />
  <hr v-else-if="part.name === 'divider'">
  <div v-else class="ui-part" :class="[`ui-${part.name}`, set.size && `ui-${set.size}`, set.look && `ui-look-${set.look}`]" :style="style" :title="hint" @contextmenu="menu">
    <template v-if="q && options">
      <label class="pc"><select :aria-label="label ?? s.label(q)" :disabled="off || !choices" :value="String(params[q.path])" @change="s.put({ [q.path]: ($event.target as HTMLSelectElement).value })"><option v-if="!choices?.some((c) => c.value === params[q!.path])" :value="String(params[q.path])">{{ params[q.path] }}</option><option v-for="c in choices" :key="c.value" :value="c.value">{{ c.label }}</option></select><span v-if="!bare">{{ label ?? s.label(q) }}</span></label>
      <span v-if="view.failed[options.command]" class="ui-note error">{{ view.failed[options.command] }}</span>
    </template>
    <div v-else-if="q && part.name === 'segments'" class="ui-segments" role="radiogroup" :aria-label="label ?? s.label(q)"><span v-if="!bare">{{ label ?? s.label(q) }}</span><div><button v-for="v in q.values" :key="v" type="button" role="radio" :aria-checked="params[q.path] === v" :aria-pressed="params[q.path] === v" :disabled="off" @click="s.put({ [q.path]: v })">{{ valueLabel(v) }}</button></div></div>
    <div v-else-if="q && part.name === 'meter'" class="ui-level" :class="way" role="meter" :aria-label="label ?? s.label(q)" :aria-valuemin="q.min" :aria-valuemax="q.max" :aria-valuenow="Number(params[q.path])" :aria-valuetext="shown(q.path)"><i v-if="sprite" :style="sprite.style" /><b v-else :style="{ '--at': place(q.path) }" /><span v-if="!bare">{{ label ?? s.label(q) }}</span></div>
    <div v-else-if="q && part.name === 'value'" class="pc"><output>{{ shown(q.path) }}</output><span v-if="!bare">{{ label ?? s.label(q) }}</span></div>
    <XyPad v-else-if="part.name === 'xy'" :x="part.targets[0]" :y="part.targets[1]" :label="label" :off="off" :height="Number(set.height) || 160" />
    <ParameterControl v-else-if="q" :parameter="q" :value="params[q.path]" :text="s.text(q.path)" :echo="set.tempo === true" :color="colorOf(set.color) ?? s.color.value" :name="label ?? s.label(q)" :bare="bare" :off="off" :shape="part.name" :upright="set.orientation === 'vertical'" :sprite="sprite?.style"
      @put="s.put({ [q!.path]: $event })" @number="s.put({ [q!.path]: $event })" @move="s.move({ [q!.path]: $event })" @calm="s.calm()" />
    <EnvelopePart v-else-if="part.name === 'envelope'" :stages="set as Record<string, string>" :height="Number(set.height) || 120" :color="colorOf(set.color)" :image="typeof set.image === 'string' ? s.picture(set.image) : undefined" :frames="Number(set.frames) || 1" />
    <FilterCurve v-else-if="part.name === 'filter_curve'" :bands="part.children.flatMap((c) => (c.kind === 'part' && c.name === 'band' ? [c.settings as Record<string, string>] : []))" :height="Number(set.height) || 220" />
    <PresetPicker v-else-if="part.name === 'presets'" :save="set.save !== false" />
    <FilesPart v-else-if="part.name === 'files'" :slot-id="target!" :label="label" :off="off" />
    <PluginCanvas v-else-if="part.name === 'canvas'" :id="target!" :height="Number(set.height) || 160" :label="label" />
    <button v-else-if="part.name === 'button'" type="button" :disabled="off || busy" :aria-pressed="down" @click="steps(set.run)"><span>{{ label }}</span></button>
    <div v-else-if="part.name === 'progress'" class="ui-progress"><template v-if="view.running?.id === target"><progress :value="view.running!.share ?? undefined" max="1" :aria-label="view.running!.title || label || target" /><button type="button" @click="panel.cancel()">{{ t("screen.cancel") }}</button></template></div>
    <p v-else-if="part.name === 'graph'" class="ui-note">{{ t("screen.noStream") }}</p>
    <span v-else-if="part.name === 'label'">{{ s.say(set.text as Said) }}</span>
    <p v-else-if="part.name === 'note'" class="ui-note" :class="kind" :role="set.kind === 'error' ? 'alert' : undefined">{{ s.say(set.text as Said) }}</p>
    <img v-else-if="part.name === 'image'" :src="s.picture(target!)" :alt="s.say(set.alt as Said)">
    <a v-else-if="part.name === 'link'" :href="String(set.to)" target="_blank" rel="noopener noreferrer" :title="String(set.to)">{{ s.say(set.text as Said) }} ({{ host }})</a>
  </div>
</template>
