<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import type { Operation } from "../core/session.ts";
import { itemOf, numberText, putItem } from "../edit/settings.ts";
import { textOf } from "../edit/text.ts";
import { channelOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import LevelMeter from "./LevelMeter.vue";
import MuteSolo from "./MuteSolo.vue";
import { useActions } from "./actions.ts";

/** One channel of the mixer, or the small one under the table. */
const { channel, tall = false } = defineProps<{ channel: string; tall?: boolean }>();
const { t } = useI18n(), desk = useDesk(), actions = useActions(), mixed = computed(() => desk.song?.channels.find((c) => c.name === channel)), node = computed(() => desk.channels.find((c) => c.name === channel)), shared = computed(() => !!desk.song?.tracks.find((x) => x.name === channel)?.shared), label = computed(() => (channel === "master" ? t("kinds.master") : channel));
const moving = ref<{ key: "gain" | "pan"; value: number } | null>(null), gain = computed(() => (moving.value?.key === "gain" ? moving.value.value : mixed.value?.gain ?? 0)), pan = computed(() => (moving.value?.key === "pan" ? moving.value.value : mixed.value?.pan ?? 0));
const operation = (key: "gain" | "pan", v: number): Operation => (s, f) => { const c = channelOf(f, channel), i = itemOf(c, key); return putItem(s, c, key, numberText(v, key === "gain" ? "db" : undefined, i?.kind === "setting" ? textOf(s, i.value) : undefined)); };
function move(key: "gain" | "pan", e: Event) { const value = Number((e.target as HTMLInputElement).value); moving.value = { key, value }; session.preview(operation(key, value), true); }
async function set(key: "gain" | "pan", value: number) { await desk.edit(operation(key, value), undefined, undefined, { mixing: true }); moving.value = null; }
/** A number from the keyboard. The highest is that of the fader, so that a slip of the hand is not too loud. */
async function typed(e: Event) {
  const input = e.target as HTMLInputElement, value = Math.max(-60, Math.min(12, input.valueAsNumber));
  if (!Number.isNaN(value) && value !== gain.value) await set("gain", value);
  input.value = gain.value.toFixed(1);
}
const panText = computed(() => (Math.abs(pan.value) < 0.005 ? t("mixer.middle") : `${t(pan.value < 0 ? "mixer.left" : "mixer.right")} ${Math.round(Math.abs(pan.value) * 100)}`)), open = (effect: number | null) => { desk.show({ channel, tab: "sound" }); desk.effect = effect; };
/** The effects and sends move where there is no room for all of them. `goesOn` tells that more are below. */
const rack = ref<HTMLElement>(), goesOn = ref(false), look = () => { const r = rack.value; goesOn.value = !!r && r.scrollTop + r.clientHeight < r.scrollHeight - 2; };
let seen: ResizeObserver | undefined;
onMounted(() => { if (!rack.value) return; seen = new ResizeObserver(look); for (const e of [rack.value, ...rack.value.children]) seen.observe(e); });
onUnmounted(() => seen?.disconnect());
</script>

<template>
  <div v-if="!tall" class="strip" :class="{ on: channel === desk.channel }" :style="{ '--c': desk.color(channel) }"><template v-if="mixed && !shared"><LevelMeter :channel="channel" /><input type="range" min="-30" max="12" step="0.1" :value="gain" :disabled="!node" :aria-label="t('mixer.volumeOf', { name: label })" :title="`${gain.toFixed(1)} dB`" @input="move('gain', $event)" @change="set('gain', Number(($event.target as HTMLInputElement).value))" @dblclick="set('gain', 0)" /></template><div class="level"><input v-if="mixed && !shared" class="num db" type="number" min="-60" max="12" step="0.1" :value="gain.toFixed(1)" :disabled="!node" :aria-label="t('mixer.decibelsOf', { name: label })" :title="t('mixer.decibels')" @change="typed" @focus="($event.target as HTMLInputElement).select()" @keydown.enter="($event.target as HTMLInputElement).blur()" /><MuteSolo v-if="desk.tracks.includes(channel)" :track="channel" /></div></div>
  <section v-else class="ch" :class="[{ on: channel === desk.channel }, node?.kind]" :style="{ '--c': desk.color(channel) }" :data-channel="channel" :aria-label="label" @contextmenu.prevent="actions.channelMenu(channel, $event)">
    <button type="button" class="nm" :title="label" @click="open(null)">{{ label }}</button>
    <div ref="rack" class="rack" :class="{ 'goes-on': goesOn }" @scroll.passive="look"><div class="ins"><button v-for="(e, i) in mixed?.effects" :key="i" type="button" :title="e.name" @click="open(i)">{{ e.name }}</button><button v-if="node && !shared" type="button" class="plus" :aria-label="t('mixer.addEffect', { name: label })" @click="desk.channel = channel; desk.browse('effect')">＋</button></div>
    <div class="sds"><button v-for="s in mixed?.sends" :key="s.to" type="button" :style="{ '--v': `${Math.max(0, Math.min(100, ((s.gain + 60) / 66) * 100))}%` }" :title="`${s.to} ${s.gain} dB`" @click="desk.show({ channel, tab: 'route' })">{{ s.to }}<span>{{ s.gain.toFixed(0) }}</span></button></div></div>
    <input class="pan" type="range" min="-1" max="1" step="0.01" :value="pan" :disabled="!node || shared" :aria-label="t('mixer.panOf', { name: label })" :aria-valuetext="panText" @input="move('pan', $event)" @change="set('pan', Number(($event.target as HTMLInputElement).value))" @dblclick="set('pan', 0)" /><small>{{ panText }}</small>
    <div class="low"><div class="scale" aria-hidden="true"><span v-for="v in [12, 0, -12, -24]" :key="v" :style="{ bottom: `${((v + 30) / 42) * 100}%` }">{{ v }}</span></div><input type="range" min="-30" max="12" step="0.1" :value="gain" :disabled="!node || shared" :aria-label="t('mixer.volumeOf', { name: label })" :aria-valuetext="`${gain.toFixed(1)} dB`" :title="t('mixer.zero')" @input="move('gain', $event)" @change="set('gain', Number(($event.target as HTMLInputElement).value))" @dblclick="set('gain', 0)" /><LevelMeter :channel="channel" /></div>
    <output v-if="shared" class="num">–</output><input v-else class="num db" type="number" min="-60" max="12" step="0.1" :value="gain.toFixed(1)" :disabled="!node" :aria-label="t('mixer.decibelsOf', { name: label })" :title="t('mixer.decibels')" @change="typed" @focus="($event.target as HTMLInputElement).select()" @keydown.enter="($event.target as HTMLInputElement).blur()" /><MuteSolo v-if="desk.tracks.includes(channel)" :track="channel" /><div v-else class="ms" />
  </section>
</template>
