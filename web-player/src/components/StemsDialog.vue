<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { Render } from "../../../engine/compiler/song.ts";
import { session } from "../core/page.ts";
import { stemChannels, stemSettings } from "../core/stems.ts";
import { useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";
import IconButton from "./IconButton.vue";

/** What to export of the song, channel by channel. The song says what is chosen first, and nothing here changes it. */
const { t } = useI18n(), desk = useDesk(), store = useSession(), box = ref<HTMLDialogElement>(), RATES = [44100, 48000, 88200, 96000];
const channels = ref<ReturnType<typeof stemChannels>>([]), chosen = ref<string[]>([]), choice = reactive({ tap: "post_fader" as Render["tap"], sampleRate: 48000, bitDepth: 24, normalize: "off" as Render["normalize"] });
watch(() => desk.stems, async (open) => {
  if (!open) { box.value?.close(); return; }
  // The last edit may not be compiled yet.
  await session.settle();
  const { made } = store.state;
  if (!desk.stems || !made) { desk.stems = false; return; }
  const { channels: first, tap, sampleRate, bitDepth, normalize } = stemSettings(made);
  channels.value = stemChannels(made); chosen.value = first;
  Object.assign(choice, { tap, sampleRate, bitDepth, normalize });
  await nextTick();
  box.value?.showModal();
}, { flush: "post" });
const fields = computed(() => [
  { name: "tap" as const, label: t("stems.tap"), options: [{ value: "post_fader", label: t("stems.post") }, { value: "pre_fader", label: t("stems.pre") }, { value: "pre_effects", label: t("stems.source") }] },
  { name: "sampleRate" as const, label: t("song.rate"), options: [...new Set([...RATES, choice.sampleRate])].sort((a, b) => a - b).map((value) => ({ value, label: `${value / 1000} kHz` })) },
  { name: "bitDepth" as const, label: t("song.depth"), options: [{ value: 16, label: "16 bit" }, { value: 24, label: "24 bit" }, { value: 32, label: "32 bit float" }] },
  { name: "normalize" as const, label: t("song.normalize"), options: [{ value: "off", label: t("song.normalizeOff") }, { value: "overload_only", label: t("song.normalizeOverload") }, { value: "on", label: t("song.normalizeOn") }] },
]);
function send() { const names = new Set(chosen.value); desk.stems = false; void session.renderStems({ ...choice, channels: channels.value.map((c) => c.name).filter((n) => names.has(n)) }); }
function read() { desk.stems = false; desk.showHelp("export-audio#stems"); }
</script>

<template>
  <dialog ref="box" class="stems" aria-labelledby="stemsTitle" @close="desk.stems = false">
    <form v-if="desk.stems" class="ask" @submit.prevent="send">
      <div class="da"><h2 id="stemsTitle">{{ t("tools.stems") }}</h2><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="desk.stems = false" /></div>
      <p>{{ t("stems.about") }}</p>
      <fieldset><legend>{{ t("stems.tracks") }}</legend>
        <div class="da"><button type="button" @click="chosen = channels.map((c) => c.name)">{{ t("stems.all") }}</button><button type="button" @click="chosen = []">{{ t("stems.none") }}</button></div>
        <div class="list"><label v-for="c in channels" :key="c.name"><input v-model="chosen" type="checkbox" :value="c.name" /><span>{{ c.name }}</span><small v-if="c.kind !== 'track'" class="dim">{{ t(`stems.${c.kind}`) }}</small></label></div>
      </fieldset>
      <div class="fields"><label v-for="f in fields" :key="f.name" :class="{ wide: f.name === 'tap' }"><span>{{ f.label }}</span><select v-model="choice[f.name]"><option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option></select></label></div>
      <div class="end"><span>{{ t("stems.count", { n: chosen.length }) }}</span><button type="button" class="read" @click="read">{{ t("help.read") }}</button><button type="button" @click="desk.stems = false">{{ t("ask.cancel") }}</button><button class="go" :disabled="!chosen.length || !store.canPlay">{{ t("stems.go") }}</button></div>
    </form>
  </dialog>
</template>
