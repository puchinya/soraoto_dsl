<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { addEntry, effectsOf, setSound } from "../edit/mix.ts";
import { channelOf } from "../edit/tree.ts";
import { session } from "../core/page.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import IconButton from "./IconButton.vue";
import { useServer } from "../stores/server.ts";
import { said, useActions } from "./actions.ts";
import { importPath } from "../core/plugin/plugins.ts";
import { type Placed, addPlugins, mySounds, soundFrom, withSound } from "./pluginActions.ts";
import { hear } from "./listen.ts";
import { STARTERS, soundLabel } from "./sounds.ts";

interface Item { key: string; label: string; plugin: string; text: string; mine?: ReturnType<typeof mySounds>[number]; under?: boolean }
const { t, te } = useI18n(), desk = useDesk(), files = useLibrary(), it = useServer(), actions = useActions(), kind = computed({ get: () => desk.offered.kind, set: (to) => { desk.offered.kind = to; } }), find = ref(""), chosen = ref(""), open = ref(new Set<string>()), ghost = ref<{ x: number; y: number; label: string } | null>(null);
const GROUPS: Record<string, string> = { EQ: "tone", ChannelStrip: "tone", Gain: "level", Compressor: "level", Limiter: "level", Sidechain: "level", NoiseGate: "level", Expander: "level", DeEsser: "level", Enveloper: "level", MultibandCompressor: "level", Distortion: "drive", AmpSimulator: "drive", Bitcrusher: "drive", Exciter: "drive", Chorus: "motion", Flanger: "motion", Phaser: "motion", Tremolo: "motion", AutoFilter: "motion", PitchShifter: "motion", Reverb: "space", Delay: "space", StereoDelay: "space" }, FIRST: Record<string, string> = { StereoDelay: "StereoDelay { time: 1/8d }", Delay: "Delay { time: 1/8 }" };
// Who opens it for one kind does not want the words of the last search.
watch(() => desk.offered, () => { find.value = ""; });
const hit = (...words: string[]) => words.join(" ").toLowerCase().includes(find.value.trim().toLowerCase()), kindOf = (plugin: string) => files.catalog[plugin]?.kind;
const mine = computed<Item[]>(() => mySounds().filter((m) => (!kind.value || m.kind === kind.value) && hit(m.label, m.plugin)).map((m) => ({ key: m.value, label: m.preset ? `${m.label} (${m.plugin})` : m.label, plugin: m.plugin, text: "", mine: m })));
const served = computed(() => mine.value.filter((i) => i.key.startsWith("+server:") || i.key.startsWith("@server:"))), added = computed(() => mine.value.filter((i) => !served.value.includes(i)));
/** The sounds in the groups of a new track, and what is in none of them. */
const sounds = computed(() => {
  if (kind.value === "effect") return [];
  const seen = new Set(STARTERS.flatMap((g) => g.names)), item = (n: string): Item => ({ key: n, label: soundLabel(n), plugin: n.split(".")[0], text: n }), rest = Object.entries(files.catalog).filter(([, e]) => e.kind === "instrument").flatMap(([p, e]) => [...(Object.keys(e.presets).length ? [] : [p]), ...Object.keys(e.presets).map((x) => `${p}.${x}`)]).filter((n) => !seen.has(n));
  return [...STARTERS.map((g) => ({ key: g.key, items: g.names.filter((n) => files.catalog[n.split(".")[0]]?.presets[n.split(".")[1]] !== undefined).map(item) })), { key: "others", items: rest.map(item) }].map((g) => ({ ...g, items: g.items.filter((i) => hit(i.label, i.key, t(`sounds.${g.key}`))) })).filter((g) => g.items.length);
});
const effects = computed(() => { if (kind.value === "instrument") return []; const all = Object.entries(files.catalog).filter(([, e]) => e.kind === "effect"); return ["tone", "level", "drive", "motion", "space", "others"].map((g) => ({ key: g, items: all.filter(([n]) => (GROUPS[n] ?? "others") === g).flatMap(([n, e]): Item[] => [{ key: n, label: n, plugin: n, text: FIRST[n] ?? n }, ...Object.keys(e.presets).map((p) => ({ key: `${n}.${p}`, label: p.replaceAll("_", " "), plugin: n, text: `${n}.${p}`, under: true }))]).filter((i) => hit(i.key, i.label, about(i.plugin))) })).filter((g) => g.items.length); });
const about = (plugin: string) => (te(`about.${plugin}`) ? t(`about.${plugin}`) : ""), all = computed(() => [...mine.value, ...sounds.value.flatMap((g) => g.items), ...effects.value.flatMap((g) => g.items)]), one = computed(() => all.value.find((i) => i.key === chosen.value)), isSound = (i: Item) => (i.mine?.kind ?? kindOf(i.plugin)) === "instrument", canSound = computed(() => ["track", "instrument"].includes(desk.kind ?? ""));
const toggle = (key: string) => { const next = new Set(open.value); if (!next.delete(key)) next.add(key); open.value = next; };
const placed = async (i: Item): Promise<Placed | undefined> => { if (!i.mine) return { kind: kindOf(i.plugin) ?? "instrument", text: () => i.text }; try { return await soundFrom(i.key); } catch (e) { session.say("error", "status.plugin", { plugin: i.label, detail: e instanceof Error ? e.message : String(e) }); } };
async function use(i: Item, channel = desk.channel) {
  const d = await placed(i);
  if (!d) return;
  if (isSound(i)) { if (await desk.edit(withSound(d, (s, f, text) => setSound(s, channelOf(f, channel), text)), said("soundSet", { name: channel, sound: i.label }))) desk.show({ channel, tab: "sound" }); return; }
  let at = 0;
  if (await desk.edit(withSound(d, (s, f, text) => { const c = channelOf(f, channel); at = effectsOf(c).length; return addEntry(s, c, "effects", text); }), said("effectAdded", { name: channel, effect: i.label }))) { desk.show({ channel, tab: "sound" }); desk.effect = at; }
}
async function fresh(i: Item) { if (isSound(i)) return actions.newTrack(i.mine ? i.key : i.text); const d = await placed(i); if (d) await actions.newBus(d); }
async function listen(i: Item) { const d = await placed(i); if (d?.row) hear.installed(d.text("Mine"), d.kind, `import plugin Mine from ${JSON.stringify(importPath(d.row))}\n`); else if (d) void hear.device(d.text(""), i.plugin); }
/** Carries a plugin with the mouse to a channel. */
function grab(i: Item, e: PointerEvent) {
  if (e.button || e.pointerType !== "mouse") return;
  const { clientX: x, clientY: y } = e;
  let over: Element | null = null;
  const move = (m: PointerEvent) => { if (!ghost.value && Math.hypot(m.clientX - x, m.clientY - y) < 6) return; ghost.value = { x: m.clientX, y: m.clientY, label: i.label }; const at = document.elementFromPoint(m.clientX, m.clientY)?.closest("[data-channel],[data-clip],#addTrack,.dock") ?? null; if (at === over) return; over?.classList.remove("over"); at?.classList.add("over"); over = at; };
  const end = (m: PointerEvent) => { removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); over?.classList.remove("over"); if (!ghost.value) return; ghost.value = null; if (m.type !== "pointerup" || !over) return; const { channel, clip } = (over as HTMLElement).dataset; if (over.id === "addTrack") void fresh(i); else void use(i, channel ?? clip?.split("/")[1] ?? desk.channel); };
  addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end);
}
</script>

<template>
  <aside class="browser" :aria-label="t('plugins.title')">
    <div class="head"><b>{{ t("plugins.title") }}</b><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="desk.plugins = false" /></div>
    <input v-model="find" type="search" :placeholder="t('plugins.find')" :aria-label="t('plugins.find')" />
    <div class="seg words" role="group"><button v-for="k in (['', 'instrument', 'effect'] as const)" :key="k" type="button" :aria-pressed="kind === k" @click="kind = k">{{ t(`plugins.${k || "all"}`) }}</button></div>
    <div class="bl">
      <template v-if="served.length"><h4 data-group="server">{{ t("server.title") }}<small v-if="it.state.mode !== 'on'" class="dim"> · {{ t("server.off") }}</small></h4><button v-for="i in served" :key="i.key" type="button" class="pi" :data-plugin="i.key" :aria-pressed="chosen === i.key" @click="chosen = i.key" @dblclick="use(i)" @pointerdown="grab(i, $event)">{{ i.label }}</button></template>
      <template v-if="added.length"><h4>{{ t("plugins.mine") }}</h4><button v-for="i in added" :key="i.key" type="button" class="pi" :aria-pressed="chosen === i.key" @click="chosen = i.key" @dblclick="use(i)" @pointerdown="grab(i, $event)">{{ i.label }}</button></template>
      <template v-if="sounds.length"><h4>{{ t("plugins.instrument") }}</h4><template v-for="g in sounds" :key="g.key"><button type="button" class="fo" :aria-expanded="!!find || open.has(g.key)" @click="toggle(g.key)">{{ find || open.has(g.key) ? "▾" : "▸" }} {{ t(`sounds.${g.key}`) }}<span class="dim">{{ g.items.length }}</span></button><template v-if="find || open.has(g.key)"><button v-for="i in g.items" :key="i.key" type="button" class="pi sub" :data-plugin="i.key" :aria-pressed="chosen === i.key" @click="chosen = i.key" @dblclick="use(i)" @pointerdown="grab(i, $event)">{{ i.label }}</button></template></template></template>
      <template v-if="effects.length"><h4>{{ t("plugins.effect") }}</h4><template v-for="g in effects" :key="g.key"><h5>{{ t(`effectGroups.${g.key}`) }}</h5><button v-for="i in g.items" :key="i.key" type="button" class="pi" :class="{ sub: i.under }" :data-plugin="i.key" :aria-pressed="chosen === i.key" @click="chosen = i.key" @dblclick="use(i)" @pointerdown="grab(i, $event)">{{ i.label }}</button></template></template>
      <p v-if="!all.length" class="empty">{{ t("explorer.nothing") }}</p><button type="button" class="link" @click="addPlugins()">＋ {{ t("folder.add") }}</button>
    </div>
    <div class="bd"><template v-if="one"><b>{{ one.mine ? one.label : one.key.replace(".", " › ").replaceAll("_", " ") }}</b><span class="dim">{{ about(one.plugin) }} <template v-if="files.catalog[one.plugin]">{{ t("plugins.settings", { n: files.catalog[one.plugin].parameters.length }) }}</template></span>
        <button type="button" class="listen" @click="listen(one)">{{ t("plugins.listen") }}</button><button v-if="!isSound(one) || canSound" type="button" class="go" @click="use(one)">{{ t(isSound(one) ? "plugins.toSound" : "plugins.toEffect", { name: desk.channel === "master" ? t("kinds.master") : desk.channel }) }}</button><button type="button" @click="fresh(one)">{{ t(isSound(one) ? "plugins.newTrack" : "plugins.newBus") }}</button></template>
      <span v-else class="dim">{{ t("plugins.choose") }}</span></div>
    <div v-if="ghost" class="ghost" :style="{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }">{{ ghost.label }}</div>
  </aside>
</template>
