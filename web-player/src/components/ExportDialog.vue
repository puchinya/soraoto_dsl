<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { FORMATS, type FileFormat, TAGS, aboutOf } from "../core/formats.ts";
import { session } from "../core/page.ts";
import { renderSettings } from "../core/session.ts";
import { type StemChoice, stemChannels, stemSettings } from "../core/stems.ts";
import { useDesk } from "../stores/desk.ts";
import { servedId } from "../core/plugin/server.ts";
import { useServer } from "../stores/server.ts";
import { useSession } from "../stores/session.ts";
import IconButton from "./IconButton.vue";
import { sendToDrive } from "./choose.ts";
import { CLIENT, DRIVE_FOLDER } from "../core/sync/client.ts";
import { useLibrary } from "../stores/library.ts";

/** How to export the song, or its channels one by one. The song says what is chosen first, and nothing here changes it. */
const { t } = useI18n(), desk = useDesk(), store = useSession(), box = ref<HTMLDialogElement>(), RATES = [44100, 48000, 88200, 96000];
const channels = ref<ReturnType<typeof stemChannels>>([]), chosen = ref<string[]>([]), choice = reactive<Omit<StemChoice, "channels">>({ format: "wav", tap: "post_fader", sampleRate: 48000, bitDepth: 24, normalize: "off", tags: [] }), zip = ref(false), /** Where the file goes. */ to = ref<"device" | "drive">("device"), exact = ref(true), it = useServer(), about = ref<ReturnType<typeof aboutOf>>({});
const /** Some of the sound that plays is not as it was made. */
  less = computed(() => it.state.quality !== "exact" && !!store.state.made?.sources.some((s) => servedId(s.module) !== undefined)), single = computed(() => desk.exporting === "stems"), depths = computed(() => FORMATS[choice.format].depths);
watch(() => desk.exporting, async (open) => {
  if (!open) { box.value?.close(); return; }
  // The last edit may not be compiled yet.
  await session.settle();
  const { made } = store.state;
  if (!desk.exporting || !made) { desk.exporting = null; return; }
  channels.value = stemChannels(made); chosen.value = stemSettings(made).channels; zip.value = false; to.value = "device"; exact.value = true;
  about.value = aboutOf(made.song);
  const { format, tap, sampleRate, bitDepth, normalize } = single.value ? stemSettings(made) : renderSettings(made);
  Object.assign(choice, { format, tap, sampleRate, bitDepth, normalize, tags: TAGS.filter((n) => about.value[n]) });
  await nextTick();
  box.value?.showModal();
}, { flush: "post" });
watch(depths, (all) => { if (choice.format !== "opus" && !all.includes(choice.bitDepth)) choice.bitDepth = all.at(-1)!; });
const files = useLibrary(), connected = computed(() => !["off", "again", "offline"].includes(files.sync.mode));
const fields = computed(() => [
  { name: "format" as const, wide: true, label: t("export.format"), options: (Object.keys(FORMATS) as FileFormat[]).filter((f) => !single.value || f !== "opus").map((value) => ({ value, label: t(`export.${value}`) })) },
  ...(single.value ? [{ name: "tap" as const, wide: true, label: t("export.tap"), options: [{ value: "post_fader", label: t("export.post") }, { value: "pre_fader", label: t("export.pre") }, { value: "pre_effects", label: t("export.source") }] }] : []),
  ...(choice.format === "opus" ? [] : [
    { name: "sampleRate" as const, label: t("song.rate"), options: [...new Set([...RATES, choice.sampleRate])].sort((a, b) => a - b).map((value) => ({ value, label: `${value / 1000} kHz` })) },
    { name: "bitDepth" as const, label: t("song.depth"), options: depths.value.map((value) => ({ value, label: value === 32 ? "32 bit float" : `${value} bit` })) },
  ]),
  { name: "normalize" as const, label: t("song.normalize"), options: [{ value: "off", label: t("song.normalizeOff") }, { value: "overload_only", label: t("song.normalizeOverload") }, { value: "on", label: t("song.normalizeOn") }] },
]);
function send() {
  const names = new Set(chosen.value), stems = single.value, far = to.value === "drive" ? sendToDrive : undefined;
  desk.exporting = null;
  if (stems) void session.renderStems({ ...choice, exact: exact.value, channels: channels.value.map((c) => c.name).filter((n) => names.has(n)) }, far);
  else { const { format, sampleRate, bitDepth, normalize, tags } = choice; void session.render({ format, sampleRate, bitDepth, normalize, tags, exact: exact.value, zip: format === "wav" && zip.value }, far); }
}
function read() { const page = single.value ? "export-audio#stems" : "export-audio"; desk.exporting = null; desk.showHelp(page); }
</script>

<template>
  <dialog ref="box" class="export" aria-labelledby="exportTitle" @close="desk.exporting = null">
    <form v-if="desk.exporting" class="ask" @submit.prevent="send">
      <div class="da"><h2 id="exportTitle">{{ single ? t("tools.stems") : t("tools.audio") }}</h2><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="desk.exporting = null" /></div>
      <p>{{ single ? t("export.aboutStems") : t("export.about") }}</p>
      <fieldset v-if="single"><legend>{{ t("export.tracks") }}</legend>
        <div class="da"><button type="button" @click="chosen = channels.map((c) => c.name)">{{ t("export.all") }}</button><button type="button" @click="chosen = []">{{ t("export.none") }}</button></div>
        <div class="list"><label v-for="c in channels" :key="c.name"><input v-model="chosen" type="checkbox" :value="c.name" /><span>{{ c.name }}</span><small v-if="c.kind !== 'track'" class="dim">{{ t(`export.${c.kind}`) }}</small></label></div>
      </fieldset>
      <div class="fields"><label v-for="f in fields" :key="f.name" :class="{ wide: f.wide }"><span>{{ f.label }}</span><select v-model="choice[f.name]"><option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option></select></label>
        <label v-if="CLIENT" class="wide"><span>{{ t("export.to") }}</span><select id="exportTo" v-model="to"><option value="device">{{ t("export.device") }}</option><option value="drive" :disabled="!connected">{{ connected ? t("export.drive", { folder: DRIVE_FOLDER }) : t("export.driveOff") }}</option></select></label></div>
      <label v-if="!single && choice.format === 'wav'" class="zip"><input v-model="zip" type="checkbox" /><span>{{ t("export.zip") }}</span></label>
      <label v-if="less" id="exact" class="zip"><input v-model="exact" type="checkbox" /><span>{{ t("export.exact") }}<small class="dim">{{ t("export.exactNote") }}</small></span></label>
      <fieldset v-if="choice.format !== 'wav' && Object.keys(about).length" class="about"><legend>{{ t("export.info") }}</legend>
        <div class="list"><label v-for="n in TAGS.filter((x) => about[x])" :key="n"><input v-model="choice.tags" type="checkbox" :value="n" /><span>{{ t(`song.${n}`) }}</span><small class="dim">{{ about[n] }}</small></label></div>
      </fieldset>
      <div class="end"><span v-if="single">{{ t("export.count", { n: chosen.length }) }}</span><button type="button" class="read" @click="read">{{ t("help.read") }}</button><button type="button" @click="desk.exporting = null">{{ t("ask.cancel") }}</button><button class="go" :disabled="(single && !chosen.length) || !store.canPlay">{{ t("export.go") }}</button></div>
    </form>
  </dialog>
</template>
